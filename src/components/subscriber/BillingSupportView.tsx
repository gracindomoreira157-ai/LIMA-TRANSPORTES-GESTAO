import React, { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  LifeBuoy,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import {
  formatBrazilianPhoneMask,
  validateCpfOrCnpj,
  type CnpjLookupResult,
} from '../../lib/brDocuments';
import { CnpjInfoCard, DocumentLookupField, QuickCepField } from '../common/DocumentCepTools';
import {
  PAYMENT_METHOD_LABELS,
  TENANT_STATUS_LABELS,
  formatBRL,
  formatDateBR,
  type Plan,
  type SubscriptionInvoice,
  type SupportTicket,
  type Tenant,
} from '../../types/domain';

interface BillingSupportViewProps {
  tenant: Tenant;
  plans: Plan[];
  isSubscriptionBlocked: boolean;
  blockReason: string;
  trialDaysRemaining?: number;
  canManageBilling?: boolean;
}

type SubTab = 'billing' | 'support' | 'company';

export const BillingSupportView: React.FC<BillingSupportViewProps> = ({
  tenant,
  plans,
  isSubscriptionBlocked,
  blockReason,
  trialDaysRemaining = 0,
  canManageBilling = true,
}) => {
  const { firebaseUser, effectiveRole, getIdToken } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('billing');
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);

  const [ipConfigured, setIpConfigured] = useState<boolean | null>(null);
  const [ipBusy, setIpBusy] = useState(false);
  const [ipMessage, setIpMessage] = useState<string | null>(null);
  const [ipError, setIpError] = useState<string | null>(null);
  const [ipCheckoutUrl, setIpCheckoutUrl] = useState<string | null>(null);
  const [ipReceiptUrl, setIpReceiptUrl] = useState<string | null>(null);
  const [lastOrderNsu, setLastOrderNsu] = useState<string>(tenant.infinitePayOrderNsu || '');
  const [lastSlug, setLastSlug] = useState<string>(tenant.infinitePaySlug || '');
  const [lastTransactionNsu, setLastTransactionNsu] = useState<string>('');

  // Support form
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const [ticketSending, setTicketSending] = useState(false);
  const [ticketSentOk, setTicketSentOk] = useState(false);

  // Company profile form
  const [companyName, setCompanyName] = useState(tenant.companyName);
  const [cnpj, setCnpj] = useState(tenant.cnpj || '');
  const [companyCep, setCompanyCep] = useState('');
  const [cnpjInfo, setCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [phone, setPhone] = useState(formatBrazilianPhoneMask(tenant.phone || ''));
  const [city, setCity] = useState(tenant.city || '');
  const [stateUf, setStateUf] = useState(tenant.state || '');
  const [savingCompany, setSavingCompany] = useState(false);
  const [companySaved, setCompanySaved] = useState(false);
  const [companyError, setCompanyError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { infinitePayConfigured?: boolean }) => {
        setIpConfigured(Boolean(d.infinitePayConfigured));
      })
      .catch(() => setIpConfigured(false));
  }, []);

  useEffect(() => {
    if (tenant.infinitePayOrderNsu && !lastOrderNsu) {
      setLastOrderNsu(tenant.infinitePayOrderNsu);
    }
    if (tenant.infinitePaySlug && !lastSlug) {
      setLastSlug(tenant.infinitePaySlug);
    }
  }, [tenant.infinitePayOrderNsu, tenant.infinitePaySlug, lastOrderNsu, lastSlug]);

  useEffect(() => {
    if (!firebaseUser || !canManageBilling) return;
    const invQ = query(
      collection(db, 'subscriptionInvoices'),
      where('tenantId', '==', tenant.id)
    );
    const unsubInv = onSnapshot(
      invQ,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionInvoice, 'id'>) }));
        list.sort((a, b) => (b.dueDate || '').localeCompare(a.dueDate || ''));
        setInvoices(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'subscriptionInvoices')
    );

    const tckQ = query(
      collection(db, 'supportTickets'),
      where('tenantId', '==', tenant.id)
    );
    const unsubTck = onSnapshot(
      tckQ,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }));
        setTickets(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'supportTickets')
    );

    return () => {
      unsubInv();
      unsubTck();
    };
  }, [firebaseUser, tenant.id, canManageBilling]);

  const verifyInfinitePayPayment = async (
    orderNsuToCheck: string,
    slugToCheck = '',
    txNsuToCheck = ''
  ) => {
    if (!orderNsuToCheck) {
      setIpError('Nenhum pedido InfinitePay vinculado para consultar.');
      return;
    }
    setIpBusy(true);
    setIpError(null);
    setIpMessage(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/infinitepay/verify-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          orderNsu: orderNsuToCheck,
          slug: slugToCheck || undefined,
          transactionNsu: txNsuToCheck || undefined,
        }),
      });
      const data = (await res.json()) as {
        paymentStatus?: string;
        paid?: boolean;
        approved?: boolean;
        captureMethod?: string | null;
        syncedToFirestore?: boolean;
        syncNote?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setIpError(data.error || 'Falha ao consultar pagamento na InfinitePay.');
        return;
      }
      const methodLabel = data.captureMethod ? ` via ${data.captureMethod.toUpperCase()}` : '';
      setIpMessage(
        `Status verificado no servidor pela InfinitePay: "${data.paymentStatus}" (${
          data.approved || data.paid ? `Pagamento confirmado${methodLabel}` : 'Ainda não pago'
        }). ${
          data.syncedToFirestore
            ? 'Plano liberado e sincronizado automaticamente!'
            : data.syncNote || 'Aguardando processamento administrativo/webhook.'
        }`
      );
    } catch {
      setIpError('Erro de rede ao verificar status do pagamento.');
    } finally {
      setIpBusy(false);
    }
  };

  // Detect return from InfinitePay Checkout redirect and verify server-side
  useEffect(() => {
    if (!firebaseUser) return;
    const params = new URLSearchParams(window.location.search);
    const returnedOrderNsu = params.get('order_nsu') || '';
    const returnedSlug = params.get('slug') || '';
    const returnedTxNsu = params.get('transaction_nsu') || '';
    const returnedReceipt = params.get('receipt_url') || '';

    if (params.get('ip_return') === '1' && returnedOrderNsu) {
      setLastOrderNsu(returnedOrderNsu);
      if (returnedSlug) setLastSlug(returnedSlug);
      if (returnedTxNsu) setLastTransactionNsu(returnedTxNsu);
      if (returnedReceipt.startsWith('https://')) {
        setIpReceiptUrl(returnedReceipt);
      }
      if (returnedOrderNsu.startsWith(`${tenant.id}__`)) {
        void verifyInfinitePayPayment(returnedOrderNsu, returnedSlug, returnedTxNsu);
      }
      try {
        window.history.replaceState({}, '', window.location.pathname);
      } catch {
        // Ignore history restrictions in sandboxed frames
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser, tenant.id]);

  const handleSubscribeInfinitePay = async (plan: Plan) => {
    setIpBusy(true);
    setIpError(null);
    setIpMessage(null);
    setIpCheckoutUrl(null);
    setIpReceiptUrl(null);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/infinitepay/create-checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tenantId: tenant.id,
          planId: plan.id,
          planName: plan.name,
          priceMonthly: plan.priceMonthly,
        }),
      });
      const data = (await res.json()) as {
        orderNsu?: string;
        slug?: string;
        checkoutUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.checkoutUrl) {
        setIpError(
          data.error || 'Não foi possível gerar o link de pagamento na InfinitePay.'
        );
        return;
      }
      if (data.orderNsu) setLastOrderNsu(data.orderNsu);
      if (data.slug) setLastSlug(data.slug);
      setIpCheckoutUrl(data.checkoutUrl);
      setIpMessage(
        'Checkout seguro da InfinitePay gerado (Pix ou Cartão de Crédito). Conclua o pagamento no botão abaixo e clique em Verificar Pagamento ou aguarde a confirmação automática.'
      );
    } catch {
      setIpError('Erro de conexão ao chamar o servidor de pagamentos.');
    } finally {
      setIpBusy(false);
    }
  };

  const handleCheckIpStatus = async () => {
    await verifyInfinitePayPayment(lastOrderNsu, lastSlug, lastTransactionNsu);
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || subject.trim().length < 3 || message.trim().length < 5) return;
    setTicketSending(true);
    setTicketSentOk(false);
    try {
      await addDoc(collection(db, 'supportTickets'), {
        tenantId: tenant.id,
        ownerUid: tenant.ownerUid,
        companyName: tenant.companyName,
        userEmail: firebaseUser.email || tenant.ownerEmail,
        subject: subject.trim().slice(0, 140),
        message: message.trim().slice(0, 1500),
        priority,
        status: 'open',
        adminReply: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubject('');
      setMessage('');
      setTicketSentOk(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportTickets');
    } finally {
      setTicketSending(false);
    }
  };

  const handleUpdateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setCompanyError(null);
    setCompanySaved(false);
    if (companyName.trim().length < 2) {
      setCompanyError('Informe a razão social da empresa.');
      return;
    }
    const cnpjCheck = validateCpfOrCnpj(cnpj);
    if (cnpj.trim() && !cnpjCheck.valid) {
      setCompanyError(cnpjCheck.error || 'CNPJ inválido.');
      return;
    }
    setSavingCompany(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.id), {
        companyName: companyName.trim().slice(0, 120),
        cnpj: cnpj.trim().slice(0, 24),
        phone: phone.trim().slice(0, 32),
        city: city.trim().slice(0, 80),
        state: stateUf.trim().toUpperCase().slice(0, 4),
        updatedAt: serverTimestamp(),
      });
      setCompanySaved(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.id}`);
    } finally {
      setSavingCompany(false);
    }
  };

  return (
    <div className="space-y-6">
      {isSubscriptionBlocked && (
        <div className="p-5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-bold text-red-900">
              Módulos operacionais temporariamente bloqueados
            </h2>
            <p className="text-xs text-red-800 mt-1 leading-relaxed">{blockReason}</p>
            <p className="text-xs text-red-700 mt-1">
              O acesso à página de Pagamento/Assinatura e ao Suporte permanece liberado para regularização.
            </p>
          </div>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setSubTab('billing')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'billing' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          Pagamento e Planos
        </button>
        <button
          type="button"
          onClick={() => setSubTab('support')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'support' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
          }`}
        >
          <LifeBuoy className="w-3.5 h-3.5" />
          Suporte
        </button>
        <button
          type="button"
          onClick={() => setSubTab('company')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            subTab === 'company' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          Dados da Empresa
        </button>
      </div>

      {subTab === 'billing' && (
        <div className="space-y-6">
          {/* Current Status Card */}
          <div className="bg-neutral-950 text-white rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs text-neutral-400">Assinatura Atual</div>
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-lg font-display font-bold">
                  Plano {tenant.planId === 'profissional' ? 'Profissional' : 'Básico'}
                </span>
                <span className="text-xs font-mono text-emerald-400">
                  · {TENANT_STATUS_LABELS[tenant.status]}
                </span>
              </div>
              {tenant.status === 'trial' && (
                <div className="text-xs text-neutral-300 font-mono tabular-nums">
                  Teste grátis 7 dias:{' '}
                  {tenant.trialStartAt
                    ? formatDateBR(tenant.trialStartAt.toDate().toISOString().slice(0, 10))
                    : '-'}{' '}
                  até{' '}
                  {tenant.trialEndAt
                    ? formatDateBR(tenant.trialEndAt.toDate().toISOString().slice(0, 10))
                    : formatDateBR(tenant.trialEndsAt)}
                  {!isSubscriptionBlocked ? ` (${trialDaysRemaining} dia(s) restante(s))` : ' (Expirado)'}
                </div>
              )}
              <div className="text-xs text-neutral-400 font-mono tabular-nums">
                Vencimento do período atual: {formatDateBR(tenant.currentPeriodEnd)}
              </div>
            </div>

            {lastOrderNsu && (
              <button
                type="button"
                disabled={ipBusy}
                onClick={() => void handleCheckIpStatus()}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Verificar Pagamento InfinitePay
              </button>
            )}
          </div>

          {ipError && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {ipError}
            </div>
          )}

          {ipMessage && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs text-emerald-900">
              <p>{ipMessage}</p>
              <div className="flex flex-wrap items-center gap-2">
                {ipCheckoutUrl && (
                  <a
                    href={ipCheckoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg"
                  >
                    Abrir Checkout Seguro da InfinitePay
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {ipReceiptUrl && (
                  <a
                    href={ipReceiptUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-neutral-900 hover:bg-neutral-800 text-white font-semibold rounded-lg"
                  >
                    Ver Comprovante InfinitePay
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
          )}

          {ipConfigured === false && (
            <div className="p-4 rounded-xl bg-neutral-100 border border-neutral-200 text-xs text-neutral-700">
              Integração InfinitePay aguardando configuração da variável privada{' '}
              <code className="font-mono font-semibold">INFINITEPAY_API_KEY</code> no servidor (e opcionalmente{' '}
              <code className="font-mono font-semibold">INFINITEPAY_HANDLE</code>).
              Enquanto isso, pagamentos manuais via Pix/Transferência são confirmados diretamente pelo Superadministrador.
            </div>
          )}

          {/* Plans Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {plans.map((plan) => {
              const isCurrent = tenant.planId === plan.id && !isSubscriptionBlocked;
              return (
                <div
                  key={plan.id}
                  className={`bg-white rounded-xl p-6 border flex flex-col justify-between ${
                    plan.id === 'profissional' ? 'border-emerald-600' : 'border-neutral-200'
                  }`}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-lg font-display font-bold text-neutral-950">{plan.name}</h3>
                      <div className="text-right">
                        <span className="text-2xl font-mono font-bold text-neutral-950 tabular-nums">
                          {formatBRL(plan.priceMonthly)}
                        </span>
                        <span className="text-xs text-neutral-500">/mês</span>
                      </div>
                    </div>
                    <p className="text-xs text-neutral-600 mt-1.5">{plan.tagline}</p>

                    <div className="mt-4 pt-4 border-t border-neutral-100 space-y-2">
                      <div className="flex justify-between text-xs">
                        <span className="text-neutral-500">Limite de Veículos</span>
                        <span className="font-mono font-semibold text-neutral-900">
                          {plan.maxVehicles >= 900 ? 'Ilimitado' : `${plan.maxVehicles} veículos`}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-neutral-500">Fretes Mensais</span>
                        <span className="font-mono font-semibold text-neutral-900">
                          {plan.maxFreightsPerMonth >= 9000 ? 'Ilimitado' : `${plan.maxFreightsPerMonth}/mês`}
                        </span>
                      </div>
                      <ul className="pt-2 space-y-1.5">
                        {plan.features.map((feat, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs text-neutral-700">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={ipBusy}
                    onClick={() => void handleSubscribeInfinitePay(plan)}
                    className={`mt-6 w-full py-2.5 px-4 text-xs font-semibold rounded-lg transition-colors ${
                      plan.id === 'profissional'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-neutral-950 hover:bg-neutral-800 text-white'
                    }`}
                  >
                    {ipBusy
                      ? 'Conectando à InfinitePay...'
                      : isCurrent
                      ? 'Renovar Plano via InfinitePay'
                      : `Assinar Plano ${plan.name} (InfinitePay)`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Invoice History */}
          <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200">
              <h3 className="text-sm font-bold text-neutral-950">Histórico de Mensalidades</h3>
            </div>
            {invoices.length === 0 ? (
              <div className="p-8 text-center text-xs text-neutral-500">
                Nenhuma fatura de mensalidade registrada ainda.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                      <th className="py-2.5 px-4">Competência</th>
                      <th className="py-2.5 px-4">Plano</th>
                      <th className="py-2.5 px-4">Vencimento</th>
                      <th className="py-2.5 px-4">Pagamento</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="py-3 px-4 font-mono font-semibold text-neutral-950">
                          {inv.referenceMonth}
                        </td>
                        <td className="py-3 px-4 capitalize text-neutral-700">{inv.planId}</td>
                        <td className="py-3 px-4 font-mono text-neutral-600">
                          {formatDateBR(inv.dueDate)}
                        </td>
                        <td className="py-3 px-4 text-neutral-700">
                          {PAYMENT_METHOD_LABELS[inv.paymentMethod]}
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          <span
                            className={
                              inv.status === 'paid'
                                ? 'text-emerald-700'
                                : inv.status === 'overdue'
                                ? 'text-red-600'
                                : 'text-amber-700'
                            }
                          >
                            {inv.status === 'paid'
                              ? 'Pago'
                              : inv.status === 'overdue'
                              ? 'Vencida'
                              : inv.status === 'cancelled'
                              ? 'Cancelada'
                              : 'Pendente'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                          {formatBRL(inv.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-6">
            <h3 className="text-sm font-bold text-neutral-950 mb-1">Abrir Chamado de Suporte</h3>
            <p className="text-xs text-neutral-500 mb-4">
              Fale com a equipe administrativa sobre faturas, desbloqueio ou dúvidas operacionais.
            </p>
            {ticketSentOk && (
              <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                Chamado enviado com sucesso. Responderemos em breve.
              </div>
            )}
            <form onSubmit={handleSubmitTicket} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Assunto *</label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Ex.: Comprovante Pix / Dúvida sobre assinatura"
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Prioridade</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'normal' | 'urgent')}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                >
                  <option value="normal">Normal</option>
                  <option value="urgent">Urgente (Bloqueio / Financeiro)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Mensagem *</label>
                <textarea
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={ticketSending}
                className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
              >
                {ticketSending ? 'Enviando...' : 'Enviar Chamado'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6">
            <h3 className="text-sm font-bold text-neutral-950 mb-4">Meus Chamados</h3>
            {tickets.length === 0 ? (
              <p className="text-xs text-neutral-500 py-6 text-center">
                Nenhum chamado aberto até o momento.
              </p>
            ) : (
              <div className="space-y-3">
                {tickets.map((t) => (
                  <div key={t.id} className="p-4 rounded-lg border border-neutral-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-neutral-950">{t.subject}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          t.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {t.status === 'resolved'
                          ? 'Resolvido'
                          : t.status === 'in_progress'
                          ? 'Em atendimento'
                          : 'Aberto'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600">{t.message}</p>
                    {t.adminReply && (
                      <div className="p-3 rounded-md bg-neutral-50 border border-neutral-200 text-xs text-neutral-800">
                        <span className="font-semibold text-emerald-700">Resposta do Suporte: </span>
                        {t.adminReply}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'company' && (
        <div className="max-w-xl bg-white border border-neutral-200 rounded-xl p-6">
          <h3 className="text-sm font-bold text-neutral-950 mb-4">Dados da Transportadora</h3>
          {companySaved && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              Dados atualizados com sucesso. Estes dados aparecem no cabeçalho dos PDFs de orçamento e frete.
            </div>
          )}
          {companyError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {companyError}
            </div>
          )}
          <form onSubmit={handleUpdateCompany} className="space-y-4">
            <DocumentLookupField
              mode="cnpj"
              label="CNPJ (consulta automática)"
              value={cnpj}
              onChangeValue={(masked) => {
                setCnpj(masked);
                if (masked.replace(/\D/g, '').length < 14) setCnpjInfo(null);
              }}
              onCnpjFound={(data) => {
                setCnpjInfo(data);
                setCompanyName(data.legalName);
                if (data.phone) setPhone(formatBrazilianPhoneMask(data.phone));
                if (data.city) setCity(data.city);
                if (data.state) setStateUf(data.state);
                if (data.cep) setCompanyCep(data.cep);
              }}
            />

            <CnpjInfoCard data={cnpjInfo} />

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Razão Social *</label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <QuickCepField
                label="CEP (ViaCEP)"
                value={companyCep}
                onChangeValue={setCompanyCep}
                onAddressFound={(cepData) => {
                  if (cepData.city) setCity(cepData.city);
                  if (cepData.state) setStateUf(cepData.state);
                }}
              />
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Telefone</label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={15}
                  value={phone}
                  onChange={(e) => setPhone(formatBrazilianPhoneMask(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-neutral-700 mb-1">Cidade</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">UF</label>
                <input
                  type="text"
                  maxLength={2}
                  value={stateUf}
                  onChange={(e) => setStateUf(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-neutral-300 rounded-lg"
                />
              </div>
            </div>
            {effectiveRole === 'COMPANY_OWNER' ? (
              <button
                type="submit"
                disabled={savingCompany}
                className="px-4 py-2.5 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg"
              >
                {savingCompany ? 'Salvando...' : 'Salvar Alterações'}
              </button>
            ) : (
              <p className="text-xs text-neutral-500">
                Somente o Proprietário da Empresa (COMPANY_OWNER) pode alterar os dados cadastrais.
              </p>
            )}
          </form>
        </div>
      )}
    </div>
  );
};
