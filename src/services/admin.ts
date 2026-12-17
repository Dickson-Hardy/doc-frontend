import { supabase } from '@/lib/supabase';
import { BASE_FEES, EARLY_REGISTRATION_DEADLINE, LATE_FEE } from '@/types/registration';

export interface AdminUser {
  email: string;
  firstName: string;
  lastName: string;
  role: string;
}

export interface ParticipationCheckIn {
  id: string;
  registrationId: string;
  attendeeType: 'primary' | 'spouse';
  scannedAt: string;
  scannerEmail: string | null;
  scannerName: string | null;
  scanSource: 'qr' | 'image_upload' | 'manual' | 'legacy';
  participant: {
    firstName: string;
    surname: string;
    email: string;
    category: string;
    paymentStatus: string;
  };
}

interface ParticipationRegistrationRow {
  firstName: string;
  surname: string;
  email: string;
  category: string;
  paymentStatus: string;
  spouseFirstName: string | null;
  spouseSurname: string | null;
  spouseEmail: string | null;
}

interface ParticipationCheckInRow {
  id: string;
  registration_id: string;
  attendee_type: 'primary' | 'spouse';
  scanned_at: string;
  scanner_email: string | null;
  scanner_name: string | null;
  scan_source: 'qr' | 'image_upload' | 'manual' | 'legacy';
  registrations: ParticipationRegistrationRow | ParticipationRegistrationRow[];
}

export interface CheckInResult {
  checkInId: string;
  alreadyCheckedIn: boolean;
  scannedAt: string;
  firstName: string;
  surname: string;
  email: string;
  category: string;
  paymentStatus: string;
  attendeeType: 'primary' | 'spouse';
}

export interface ManualPaymentConfirmation {
  auditId: string;
  registrationId: string;
  paymentStatus: string;
  paidAt: string;
}

export interface EmailRecipient {
  id: string;
  email: string;
  firstName: string;
  surname: string;
  category: string;
  paidAt: string | null;
  createdAt: string;
}

export interface BulkEmailResult {
  status: 'completed';
  requested: number;
  sent: number;
  failed: number;
  results: Array<{
    registrationId: string;
    email?: string;
    status: 'sent' | 'failed';
    message?: string;
  }>;
}

const mapParticipationCheckIn = (row: ParticipationCheckInRow): ParticipationCheckIn => {
  const registration = Array.isArray(row.registrations)
    ? row.registrations[0]
    : row.registrations;
  const participant = row.attendee_type === 'spouse'
    ? {
        ...registration,
        firstName: registration.spouseFirstName || '',
        surname: registration.spouseSurname || '',
        email: registration.spouseEmail || '',
      }
    : registration;

  return {
    id: row.id,
    registrationId: row.registration_id,
    attendeeType: row.attendee_type,
    scannedAt: row.scanned_at,
    scannerEmail: row.scanner_email,
    scannerName: row.scanner_name,
    scanSource: row.scan_source,
    participant: {
      firstName: participant.firstName,
      surname: participant.surname,
      email: participant.email,
      category: participant.category,
      paymentStatus: participant.paymentStatus,
    },
  };
};

const fetchParticipationCheckInsPage = async (page = 1, limit = 25) => {
  const offset = Math.max(0, page - 1) * limit;
  const { data, count, error } = await supabase
    .from('participation_check_ins')
    .select(`
      id,
      registration_id,
      attendee_type,
      scanned_at,
      scanner_email,
      scanner_name,
      scan_source,
      registrations!inner (
        firstName,
        surname,
        email,
        category,
        paymentStatus,
        spouseFirstName,
        spouseSurname,
        spouseEmail
      )
    `, { count: 'exact' })
    .order('scanned_at', { ascending: false })
    .range(offset, offset + Math.max(0, limit - 1));

  if (error) throw error;
  return {
    data: ((data || []) as unknown as ParticipationCheckInRow[]).map(mapParticipationCheckIn),
    total: count || 0,
  };
};

export const authApi = {
  login: async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw new Error(error.message);
    return {
      access_token: data.session.access_token,
      user: {
        email: data.user.email!,
        firstName: data.user.user_metadata?.firstName || '',
        lastName: data.user.user_metadata?.lastName || '',
        role: data.user.user_metadata?.role || 'admin',
      },
    };
  },

  logout: async () => {
    await supabase.auth.signOut();
  },
};

export const adminApi = {
  getStats: async () => {
    const [regCount, paidCount, pendingCount, abandonedCount] = await Promise.all([
      supabase.from('registrations').select('*', { count: 'exact', head: true }),
      supabase.from('registrations').select('*', { count: 'exact', head: true }).eq('paymentStatus', 'paid'),
      supabase.from('registrations').select('*', { count: 'exact', head: true }).eq('paymentStatus', 'pending'),
      supabase.from('registrations').select('*', { count: 'exact', head: true }).eq('paymentStatus', 'abandoned'),
    ]);

    const { data: paidRows } = await supabase
      .from('registrations')
      .select('totalAmount, splitCode')
      .eq('paymentStatus', 'paid');

    const revenue = (paidRows || []).reduce((sum, r) => sum + (r.totalAmount || 0), 0);
    const splitPayments = (paidRows || []).filter(r => r.splitCode).length;

    const categoryBreakdown = await supabase.from('registrations').select('category');
    const categories: Record<string, number> = {};
    (categoryBreakdown.data || []).forEach(r => {
      categories[r.category] = (categories[r.category] || 0) + 1;
    });

    return {
      total: regCount.count || 0,
      paid: paidCount.count || 0,
      pending: pendingCount.count || 0,
      abandoned: abandonedCount.count || 0,
      revenue,
      splitPayments,
      categories,
    };
  },

  getRegistrations: async (params: {
    page?: number;
    limit?: number;
    status?: string;
    category?: string;
    search?: string;
  } = {}) => {
    const { page = 1, limit = 20, status, category, search } = params;
    const offset = (page - 1) * limit;

    let query = supabase.from('registrations').select('*', { count: 'exact' });

    if (status && status !== 'all') {
      query = query.eq('paymentStatus', status);
    }
    if (category && category !== 'all') {
      query = query.eq('category', category);
    }
    if (search) {
      query = query.or(`email.ilike.%${search}%,firstName.ilike.%${search}%,surname.ilike.%${search}%,phone.ilike.%${search}%`);
    }

    const { data, count, error } = await query
      .order('createdAt', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    return { data: data || [], total: count || 0 };
  },

  requeryPayment: async (registrationId: string) => {
    const { data: reg, error: fetchError } = await supabase
      .from('registrations')
      .select('paymentReference')
      .eq('id', registrationId)
      .single();

    if (fetchError || !reg?.paymentReference) {
      throw new Error('No payment reference found');
    }

    const { data, error } = await supabase.functions.invoke('paystack-verify', {
      body: { reference: reg.paymentReference },
    });
    if (error) throw error;
    return data;
  },

  resendEmail: async (registrationId: string) => {
    const { data, error } = await supabase.functions.invoke('send-email', {
      body: { registrationId },
    });
    if (error) throw error;
    return data;
  },

  getEmailRecipients: async (params: {
    page?: number;
    limit?: number;
    category?: string;
    search?: string;
  } = {}) => {
    const { page = 1, limit = 50, category, search } = params;
    const offset = (page - 1) * limit;
    let query = supabase
      .from('registrations')
      .select('id, email, firstName, surname, category, paidAt, createdAt', { count: 'exact' })
      .eq('paymentStatus', 'paid');

    if (category && category !== 'all') {
      query = query.eq('category', category);
    }
    if (search?.trim()) {
      const safeSearch = search.trim().replace(/[,%()]/g, ' ');
      query = query.or(
        `email.ilike.%${safeSearch}%,firstName.ilike.%${safeSearch}%,surname.ilike.%${safeSearch}%`,
      );
    }

    const { data, count, error } = await query
      .order('paidAt', { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    return {
      data: (data || []) as EmailRecipient[],
      total: count || 0,
    };
  },

  sendConfirmationEmails: async (registrationIds: string[]): Promise<BulkEmailResult> => {
    const { data, error } = await supabase.functions.invoke('bulk-send-confirmations', {
      body: { registrationIds },
    });

    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    return data as BulkEmailResult;
  },

  sendCertificate: async (payload: {
    recipientEmail: string;
    recipientName: string;
    subject: string;
    message: string;
    pdfBase64: string;
    filename: string;
  }) => {
    const { data, error } = await supabase.functions.invoke('send-certificate', {
      body: payload,
    });
    if (error) {
      // Surface the function's own error message instead of a generic "non-2xx" one.
      const context = (error as { context?: Response }).context;
      if (context && typeof context.json === 'function') {
        const body = await context.json().catch(() => null);
        if (body?.error) throw new Error(body.error);
      }
      throw error;
    }
    return data;
  },

  getSpouseRegistrations: async () => {
    const { data, error } = await supabase
      .from('registrations')
      .select('*')
      .eq('category', 'doctor-with-spouse')
      .order('createdAt', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  fixSpouseDetails: async (registrationId: string, updates: any) => {
    const { data, error } = await supabase
      .from('registrations')
      .update(updates)
      .eq('id', registrationId)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  getEmailLogs: async (page = 1, limit = 50) => {
    const offset = (page - 1) * limit;
    const { data, count, error } = await supabase
      .from('email_logs')
      .select('*', { count: 'exact' })
      .order('sentAt', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    return { data: data || [], total: count || 0 };
  },

  verifyAttendance: async (
    registrationId: string,
    scanSource: 'qr' | 'image_upload' | 'manual' = 'qr',
    attendeeType?: 'primary' | 'spouse',
  ): Promise<CheckInResult> => {
    const { data, error } = await supabase.rpc('check_in_registration', {
      p_registration_id: registrationId,
      p_scan_source: scanSource,
      p_attendee_type: attendeeType ?? 'select',
    });

    if (error) throw error;
    const checkIn = data?.[0];
    if (!checkIn) throw new Error('Check-in was not recorded');

    return {
      checkInId: checkIn.check_in_id,
      alreadyCheckedIn: checkIn.already_checked_in,
      scannedAt: checkIn.scanned_at,
      firstName: checkIn.first_name,
      surname: checkIn.surname,
      email: checkIn.email,
      category: checkIn.category,
      paymentStatus: checkIn.payment_status,
      attendeeType: checkIn.attendee_type,
    };
  },

  getParticipationCheckIns: fetchParticipationCheckInsPage,

  getAllParticipationCheckIns: async () => {
    const pageSize = 1000;
    const firstPage = await fetchParticipationCheckInsPage(1, pageSize);
    if (firstPage.data.length >= firstPage.total) return firstPage;

    const remainingPageCount = Math.ceil((firstPage.total - firstPage.data.length) / pageSize);
    const remainingPages = await Promise.all(
      Array.from(
        { length: remainingPageCount },
        (_, index) => fetchParticipationCheckInsPage(index + 2, pageSize),
      ),
    );

    return {
      data: [firstPage.data, ...remainingPages.map((page) => page.data)].flat(),
      total: firstPage.total,
    };
  },

  getPricingAudit: async () => {
    const { data, error } = await supabase
      .from('registrations')
      .select('*')
      .eq('paymentStatus', 'paid');
    if (error) throw error;

    return (data || []).map((reg: any) => {
      const baseFee = BASE_FEES[reg.category] || 0;
      const createdAt = new Date(reg.createdAt);
      const isVirtual = reg.category?.startsWith('virtual-');
      const lateFee = createdAt > EARLY_REGISTRATION_DEADLINE && !isVirtual ? LATE_FEE : 0;
      const expectedPrice = baseFee + lateFee;
      const dbAmount = reg.totalAmount || 0;
      const discrepancies: string[] = [];

      if (dbAmount !== expectedPrice) {
        discrepancies.push(`DB amount (₦${dbAmount.toLocaleString()}) differs from expected (₦${expectedPrice.toLocaleString()})`);
      }
      if (reg.baseFee !== baseFee) {
        discrepancies.push(`Base fee (₦${reg.baseFee?.toLocaleString()}) differs from category price (₦${baseFee.toLocaleString()})`);
      }

      return {
        registrationId: reg.id,
        name: `${reg.firstName} ${reg.surname}`,
        email: reg.email,
        category: reg.category,
        expectedPrice,
        dbAmount,
        paystackAmount: null,
        paidAt: reg.paidAt || null,
        createdAt: reg.createdAt,
        discrepancies,
        correctPrice: discrepancies.length === 0,
      };
    });
  },

  fixPricing: async (registrationId: string) => {
    const { data: reg, error: fetchError } = await supabase
      .from('registrations')
      .select('*')
      .eq('id', registrationId)
      .single();

    if (fetchError || !reg) throw new Error('Registration not found');

    const { data, error } = await supabase
      .from('registrations')
      .update({ totalAmount: reg.baseFee + (reg.lateFee || 0) })
      .eq('id', registrationId)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  getSettings: async () => {
    const { data, error } = await supabase.from('app_settings').select('*');
    if (error) throw error;
    return data || [];
  },

  getPaystackStatus: async () => {
    const { data: settings } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'paystack_split_code')
      .single();
    return {
      configured: !!settings?.value,
      splitCode: settings?.value || null,
    };
  },

  updateSettings: async (key: string, value: string) => {
    const { data, error } = await supabase
      .from('app_settings')
      .upsert({ key, value }, { onConflict: 'key' })
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  confirmPaymentManually: async (
    registrationId: string,
    reason: string,
  ): Promise<ManualPaymentConfirmation> => {
    const { data, error } = await supabase.rpc('confirm_registration_payment_manually', {
      p_registration_id: registrationId,
      p_reason: reason,
    });
    if (error) throw error;
    const result = data?.[0];
    if (!result) throw new Error('Payment confirmation was not recorded');
    return {
      auditId: result.audit_id,
      registrationId: result.registration_id,
      paymentStatus: result.payment_status,
      paidAt: result.paid_at,
    };
  },

  undoManualPaymentConfirmation: async (auditId: string, reason: string) => {
    const { data, error } = await supabase.rpc('revert_manual_payment_confirmation', {
      p_audit_id: auditId,
      p_reason: reason,
    });
    if (error) throw error;
    const result = data?.[0];
    if (!result) throw new Error('Payment confirmation was not reverted');
    return result;
  },

  getRegistration: async (id: string) => {
    const { data, error } = await supabase
      .from('registrations')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    return data;
  },
};
