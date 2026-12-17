import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_PDF_BASE64_LENGTH = 7 * 1024 * 1024; // ~5 MB PDF
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );

  // Only active admins may send certificates (scanner logins are refused).
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Authentication required" }, 401);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  const userEmail = userData?.user?.email;
  if (userError || !userEmail) return json({ error: "Invalid session" }, 401);

  const { data: adminUser, error: adminError } = await supabase
    .from("admin_users")
    .select("id")
    .ilike("email", userEmail)
    .eq("isActive", true)
    .limit(1)
    .maybeSingle();
  if (adminError) return json({ error: adminError.message }, 500);
  if (!adminUser) return json({ error: "Admin access required" }, 403);

  let recipientEmail = "";
  let subject = "";
  try {
    const body = await req.json();
    recipientEmail = String(body.recipientEmail ?? "").trim().toLowerCase();
    const recipientName = String(body.recipientName ?? "").trim();
    subject = String(body.subject ?? "").trim() || "Your CME Certificate - CMDA Conference 2026";
    const message = String(body.message ?? "").trim();
    const pdfBase64 = String(body.pdfBase64 ?? "");
    const filename = String(body.filename ?? "CME_Certificate.pdf").replace(/[^\w.\- ]/g, "_");

    if (!EMAIL_RE.test(recipientEmail)) throw new Error("Invalid recipient email");
    if (!recipientName) throw new Error("Missing recipient name");
    if (!pdfBase64) throw new Error("Missing certificate PDF");
    if (pdfBase64.length > MAX_PDF_BASE64_LENGTH) throw new Error("Certificate PDF is too large (max 5 MB)");
    if (subject.length > 200) throw new Error("Subject is too long");
    if (message.length > 5000) throw new Error("Message is too long");

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) throw new Error("RESEND_API_KEY not configured");

    const fromEmail = Deno.env.get("RESEND_FROM")
      || Deno.env.get("EMAIL_FROM")
      || "CMDA Nigeria <conference@dnconference.cmdanigeria.net>";

    const personalise = (text: string) => text.replace(/\{\{\s*name\s*\}\}/gi, recipientName);
    const bodyText = personalise(
      message ||
        "Dear {{name}},\n\nThank you for attending the CMDA National Conference 2026. Please find your CME certificate attached.",
    );
    const finalSubject = personalise(subject);

    const htmlContent = `
<!DOCTYPE html>
<html>
<body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 24px; text-align: center; border-radius: 10px 10px 0 0;">
      <h1 style="margin: 0;">Your CME Certificate</h1>
      <p style="margin: 4px 0 0;">CMDA National Conference 2026</p>
    </div>
    <div style="background: #f9f9f9; padding: 24px; border-radius: 0 0 10px 10px;">
      ${escapeHtml(bodyText).replace(/\n/g, "<br />")}
      <p style="margin-top: 24px; font-size: 13px; color: #666;">Your certificate is attached to this email as a PDF.</p>
      <p style="font-size: 13px; color: #666;">For any inquiries, please contact us at <a href="mailto:conference@cmdanigeria.org">conference@cmdanigeria.org</a></p>
    </div>
    <p style="text-align: center; margin-top: 24px; color: #666; font-size: 12px;">© 2026 Christian Medical &amp; Dental Association of Nigeria</p>
  </div>
</body>
</html>`;

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [recipientEmail],
        subject: finalSubject,
        text: `${bodyText}\n\nYour certificate is attached to this email as a PDF.`,
        html: htmlContent,
        attachments: [{ filename, content: pdfBase64 }],
      }),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.message || result.error || `Resend API error: ${response.status}`);
    }

    await supabase.from("email_logs").insert({
      recipientEmail,
      subject: finalSubject,
      status: "sent",
      source: "certificate",
    });

    return json({ status: "sent", id: result.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Certificate email error:", message);
    if (recipientEmail) {
      await supabase.from("email_logs").insert({
        recipientEmail,
        subject: subject || "CME Certificate",
        status: "failed",
        errorMessage: message,
        source: "certificate",
      });
    }
    return json({ error: message }, 400);
  }
});
