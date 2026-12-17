import { useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { adminApi } from '@/services/admin';
import { CertificatePreview } from '@/components/admin/CertificatePreview';
import {
  CERTIFICATE_FONTS,
  DEFAULT_LAYOUT,
  bytesToBase64,
  certificateFileName,
  certificateName,
  createCertificateGenerator,
  parseRecipientsFile,
  readTemplateFile,
  type CertificateFontName,
  type CertificateRecipient,
  type CertificateTemplate,
  type NameLayout,
  type NameOrder,
} from '@/lib/certificates';

type SendStatus = 'pending' | 'sending' | 'sent' | 'failed';

interface RecipientRow extends CertificateRecipient {
  status: SendStatus;
  error?: string;
}

const DEFAULT_SUBJECT = 'Your CME Certificate - CMDA National Conference 2026';
const DEFAULT_MESSAGE =
  'Dear {{name}},\n\nThank you for attending the CMDA National Conference 2026. Please find your CME certificate attached.\n\nGod bless you.\n\nCMDA Nigeria';

// Resend allows a few requests per second; stay comfortably below that.
const DELAY_BETWEEN_EMAILS_MS = 600;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const downloadPdf = (bytes: Uint8Array, fileName: string) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const Certificates = () => {
  const { toast } = useToast();

  const [template, setTemplate] = useState<CertificateTemplate | null>(null);
  const [layout, setLayout] = useState<NameLayout>(DEFAULT_LAYOUT);
  const [sampleName, setSampleName] = useState('Okonkwo Chiamaka Adaeze');

  const [recipients, setRecipients] = useState<RecipientRow[]>([]);
  const [recipientsFileName, setRecipientsFileName] = useState('');
  const [skipped, setSkipped] = useState<{ row: number; reason: string }[]>([]);

  const [subject, setSubject] = useState(DEFAULT_SUBJECT);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);

  const [sending, setSending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const stopRequested = useRef(false);

  const counts = useMemo(() => {
    const c = { pending: 0, sending: 0, sent: 0, failed: 0 };
    recipients.forEach((r) => c[r.status]++);
    return c;
  }, [recipients]);

  const toSend = counts.pending + counts.failed;
  const done = counts.sent + counts.failed;
  const updateLayout = (patch: Partial<NameLayout>) => setLayout((l) => ({ ...l, ...patch }));

  const handleTemplateUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: 'Template too large', description: 'Please use a file under 5 MB.', variant: 'destructive' });
      return;
    }
    try {
      setTemplate(await readTemplateFile(file));
    } catch (err) {
      toast({ title: 'Could not use template', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const handleRecipientsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = await parseRecipientsFile(file);
      setRecipients(parsed.recipients.map((r) => ({ ...r, status: 'pending' })));
      setSkipped(parsed.skipped);
      setRecipientsFileName(file.name);
      toast({
        title: `${parsed.recipients.length} attendees loaded`,
        description: parsed.skipped.length ? `${parsed.skipped.length} ${parsed.skipped.length === 1 ? 'row was' : 'rows were'} skipped — see the list below.` : undefined,
      });
    } catch (err) {
      toast({ title: 'Could not read the attendee list', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const handleDownloadSample = async () => {
    if (!template) return;
    try {
      const generator = await createCertificateGenerator(template, layout);
      downloadPdf(await generator.generate(sampleName || 'Sample Name'), certificateFileName(sampleName));
    } catch (err) {
      toast({ title: 'Could not create the sample', description: (err as Error).message, variant: 'destructive' });
    }
  };

  const setRowStatus = (email: string, status: SendStatus, error?: string) =>
    setRecipients((rows) => rows.map((r) => (r.email === email ? { ...r, status, error } : r)));

  const sendAll = async () => {
    if (!template) return;
    setConfirmOpen(false);
    setSending(true);
    stopRequested.current = false;

    let sent = 0;
    let failed = 0;
    try {
      const generator = await createCertificateGenerator(template, layout);
      const queue = recipients.filter((r) => r.status === 'pending' || r.status === 'failed');

      for (let i = 0; i < queue.length; i++) {
        if (stopRequested.current) break;
        const r = queue[i];
        setRowStatus(r.email, 'sending');
        try {
          const pdf = await generator.generate(certificateName(r, layout.nameOrder));
          await adminApi.sendCertificate({
            recipientEmail: r.email,
            recipientName: r.name,
            subject,
            message,
            pdfBase64: bytesToBase64(pdf),
            filename: certificateFileName(r.name),
          });
          setRowStatus(r.email, 'sent');
          sent++;
        } catch (err) {
          setRowStatus(r.email, 'failed', (err as Error).message);
          failed++;
        }
        if (i < queue.length - 1) await sleep(DELAY_BETWEEN_EMAILS_MS);
      }
    } catch (err) {
      toast({ title: 'Sending stopped', description: (err as Error).message, variant: 'destructive' });
    } finally {
      setSending(false);
      setRecipients((rows) => rows.map((r) => (r.status === 'sending' ? { ...r, status: 'pending' } : r)));
    }

    toast({
      title: stopRequested.current ? 'Sending paused' : 'Finished sending',
      description: `${sent} sent${failed ? `, ${failed} failed` : ''}.`,
      variant: failed ? 'destructive' : undefined,
    });
  };

  const removeRecipient = (email: string) => setRecipients((rows) => rows.filter((r) => r.email !== email));

  const statusBadge = (row: RecipientRow) => {
    switch (row.status) {
      case 'sent':
        return <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100"><CheckCircle className="mr-1 h-3 w-3" />Sent</Badge>;
      case 'failed':
        return <Badge className="bg-red-100 text-red-700 hover:bg-red-100" title={row.error}><XCircle className="mr-1 h-3 w-3" />Failed</Badge>;
      case 'sending':
        return <Badge className="bg-sky-100 text-sky-700 hover:bg-sky-100"><Loader2 className="mr-1 h-3 w-3 animate-spin" />Sending</Badge>;
      default:
        return <Badge variant="outline" className="text-slate-500">Waiting</Badge>;
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Award className="h-6 w-6 text-slate-500" />
          CME Certificates
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Upload a certificate template and a list of attendees. Each attendee is emailed a PDF certificate with their name on it.
        </p>
      </div>

      {/* Step 1: template */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">1. Certificate template</CardTitle>
          <CardDescription>
            A blank certificate as PDF, PNG or JPG. Then click on the preview where the attendee's name should go.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild variant="outline" disabled={sending}>
              <label className="cursor-pointer">
                <Upload className="mr-2 h-4 w-4" />
                {template ? 'Change template' : 'Upload template'}
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="hidden" onChange={handleTemplateUpload} disabled={sending} />
              </label>
            </Button>
            {template && <span className="text-sm text-slate-600">{template.fileName}</span>}
          </div>

          {template && (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
              <CertificatePreview
                template={template}
                layout={layout}
                sampleName={sampleName}
                onPlace={(x, y) => updateLayout({ x, y })}
              />

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="sample-name">Sample name (for preview)</Label>
                  <Input id="sample-name" value={sampleName} onChange={(e) => setSampleName(e.target.value)} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Name starts</Label>
                    <Select value={layout.align} onValueChange={(v) => updateLayout({ align: v as NameLayout['align'] })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="left">At the click (left)</SelectItem>
                        <SelectItem value="center">Centred on click</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Name order</Label>
                    <Select value={layout.nameOrder} onValueChange={(v) => updateLayout({ nameOrder: v as NameOrder })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="surname-first">Surname first</SelectItem>
                        <SelectItem value="first-last">First name first</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <p className="-mt-2 text-xs text-slate-500">
                  Name order applies when the sheet has separate Surname / First Name / Middle Name columns.
                </p>

                <div className="space-y-1.5">
                  <Label>Font</Label>
                  <Select value={layout.font} onValueChange={(v) => updateLayout({ font: v as CertificateFontName })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.keys(CERTIFICATE_FONTS).map((f) => (
                        <SelectItem key={f} value={f}>{f}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Font size: {layout.fontSize}pt</Label>
                  <Slider min={6} max={96} step={1} value={[layout.fontSize]} onValueChange={([v]) => updateLayout({ fontSize: v })} />
                </div>

                <div className="space-y-1.5">
                  <Label>Maximum name width: {Math.round(layout.maxWidth * 100)}% of page</Label>
                  <Slider min={20} max={100} step={1} value={[layout.maxWidth * 100]} onValueChange={([v]) => updateLayout({ maxWidth: v / 100 })} />
                  <p className="text-xs text-slate-500">Long names are shrunk to fit inside the dashed line.</p>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="name-color">Colour</Label>
                  <input
                    id="name-color"
                    type="color"
                    value={layout.color}
                    onChange={(e) => updateLayout({ color: e.target.value })}
                    className="h-9 w-16 cursor-pointer rounded border border-slate-200"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="uppercase">Names in CAPITALS</Label>
                  <Switch id="uppercase" checked={layout.uppercase} onCheckedChange={(v) => updateLayout({ uppercase: v })} />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Across (%)</Label>
                    <Input type="number" min={0} max={100} step={0.5} value={+(layout.x * 100).toFixed(1)} onChange={(e) => updateLayout({ x: Math.min(Math.max(+e.target.value, 0), 100) / 100 })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Down (%)</Label>
                    <Input type="number" min={0} max={100} step={0.5} value={+(layout.y * 100).toFixed(1)} onChange={(e) => updateLayout({ y: Math.min(Math.max(+e.target.value, 0), 100) / 100 })} />
                  </div>
                </div>

                <Button variant="secondary" className="w-full" onClick={handleDownloadSample}>
                  <Download className="mr-2 h-4 w-4" />
                  Download sample PDF
                </Button>
                <p className="text-xs text-slate-500">
                  The preview is approximate. Download a sample to check the exact result before sending.
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 2: attendees */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">2. Attendees</CardTitle>
          <CardDescription>
            An Excel (.xlsx) or CSV file. The first row must have column headings: <strong>Surname</strong>, <strong>First Name</strong> and{' '}
            <strong>Middle Name</strong> columns (or a single <strong>Name</strong> column, used exactly as written) and an{' '}
            <strong>Email</strong> column.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild variant="outline" disabled={sending}>
              <label className="cursor-pointer">
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                {recipients.length ? 'Upload a different list' : 'Upload attendee list'}
                <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleRecipientsUpload} disabled={sending} />
              </label>
            </Button>
            {recipientsFileName && (
              <span className="text-sm text-slate-600">
                {recipientsFileName} · {recipients.length} attendees
              </span>
            )}
          </div>

          {skipped.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <p className="font-medium">{skipped.length} {skipped.length === 1 ? 'row was' : 'rows were'} skipped:</p>
              <ul className="mt-1 max-h-32 list-disc overflow-y-auto pl-5">
                {skipped.map((s) => (
                  <li key={s.row}>Row {s.row}: {s.reason}</li>
                ))}
              </ul>
            </div>
          )}

          {recipients.length > 0 && (
            <div className="max-h-[420px] overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2 font-medium">#</th>
                    <th className="px-3 py-2 font-medium">Name on certificate</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {recipients.map((r, i) => (
                    <tr key={r.email} className="border-t border-slate-100">
                      <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                      <td className="px-3 py-2 text-slate-900">
                        {layout.uppercase ? certificateName(r, layout.nameOrder).toUpperCase() : certificateName(r, layout.nameOrder)}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{r.email}</td>
                      <td className="px-3 py-2">
                        {statusBadge(r)}
                        {r.status === 'failed' && r.error && <p className="mt-1 text-xs text-red-600">{r.error}</p>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={sending || r.status === 'sent'} onClick={() => removeRecipient(r.email)} title="Remove from list">
                          <Trash2 className="h-4 w-4 text-slate-400" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 3: email */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">3. Email</CardTitle>
          <CardDescription>
            Write <code className="rounded bg-slate-100 px-1">{'{{name}}'}</code> where you want the attendee's name to appear.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="subject">Subject</Label>
            <Input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} disabled={sending} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="message">Message</Label>
            <Textarea id="message" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={5000} disabled={sending} />
          </div>
        </CardContent>
      </Card>

      {/* Send */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          {recipients.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-4 text-sm text-slate-600">
                <span>{counts.sent} sent</span>
                <span>{counts.failed} failed</span>
                <span>{counts.pending + counts.sending} waiting</span>
              </div>
              <Progress value={(done / recipients.length) * 100} />
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            {sending ? (
              <Button variant="outline" onClick={() => (stopRequested.current = true)}>
                <Square className="mr-2 h-4 w-4" />
                Stop after current email
              </Button>
            ) : (
              <Button onClick={() => setConfirmOpen(true)} disabled={!template || toSend === 0 || !subject.trim()}>
                {counts.failed > 0 && counts.pending === 0 ? <RotateCcw className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
                {counts.failed > 0 && counts.pending === 0
                  ? `Retry ${counts.failed} failed`
                  : `Send ${toSend} certificate${toSend === 1 ? '' : 's'}`}
              </Button>
            )}
          </div>
          {sending && (
            <p className="text-sm text-amber-700">Keep this page open until sending finishes.</p>
          )}
          {!template && <p className="text-sm text-slate-500">Upload a template to continue.</p>}
        </CardContent>
      </Card>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send {toSend} certificate{toSend === 1 ? '' : 's'}?</AlertDialogTitle>
            <AlertDialogDescription>
              Each attendee will receive an email titled “{subject}” with their certificate attached. This cannot be undone.
              Have you downloaded a sample to check the name position?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={sendAll}>Send now</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Certificates;
