import React, { useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { CheckCircle2, Plus, Trash2, Wallet, X } from 'lucide-react';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import {
  GENERAL_EXPENSE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  formatBRL,
  formatDateBR,
  todayISO,
  type Client,
  type GeneralExpense,
  type GeneralExpenseCategory,
  type PaymentMethod,
  type Receivable,
  type ReceivableStatus,
  type Revenue,
  type RevenueCategory,
} from '../../types/domain';

interface FinancialViewProps {
  tenantId: string;
  ownerUid: string;
  revenues: Revenue[];
  generalExpenses: GeneralExpense[];
  receivables: Receivable[];
  clients: Client[];
}

type FinTab = 'receivables' | 'revenues' | 'expenses';

export const FinancialView: React.FC<FinancialViewProps> = ({
  tenantId,
  ownerUid,
  revenues,
  generalExpenses,
  receivables,
  clients,
}) => {
  const [tab, setTab] = useState<FinTab>('receivables');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Settle receivable modal
  const [settlingRec, setSettlingRec] = useState<Receivable | null>(null);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('pix');

  // Form fields
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [revCategory, setRevCategory] = useState<RevenueCategory>('frete');
  const [expCategory, setExpCategory] = useState<GeneralExpenseCategory>('administrativo');
  const [expStatus, setExpStatus] = useState<'paid' | 'pending'>('paid');
  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [recStatus, setRecStatus] = useState<ReceivableStatus>('pending');
  const [notes, setNotes] = useState('');

  const openModal = () => {
    setDescription('');
    setAmount('');
    setDate(todayISO());
    setPaymentMethod('pix');
    setRevCategory('frete');
    setExpCategory('administrativo');
    setExpStatus('paid');
    setClientId('');
    setClientName('');
    setRecStatus('pending');
    setNotes('');
    setModalOpen(true);
  };

  const clampMoney = (raw: string | number): number => {
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(100000000, Math.round(n * 100) / 100);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = clampMoney(amount);
    const cleanDesc = description.trim().slice(0, 160);
    const cleanDate = (date || todayISO()).trim().slice(0, 32);
    if (num <= 0 || cleanDesc.length < 2 || !ownerUid.trim()) return;
    setSaving(true);

    try {
      if (tab === 'revenues') {
        const colPath = `tenants/${tenantId}/revenues`;
        await addDoc(collection(db, colPath), {
          tenantId,
          ownerUid: ownerUid.trim(),
          description: cleanDesc,
          clientId: clientId.trim().slice(0, 128),
          clientName: clientName.trim().slice(0, 120),
          freightId: '',
          amount: num,
          date: cleanDate,
          paymentMethod,
          category: revCategory,
          notes: notes.trim().slice(0, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (tab === 'expenses') {
        const colPath = `tenants/${tenantId}/generalExpenses`;
        await addDoc(collection(db, colPath), {
          tenantId,
          ownerUid: ownerUid.trim(),
          description: cleanDesc,
          category: expCategory,
          amount: num,
          date: cleanDate,
          paymentMethod,
          status: expStatus,
          notes: notes.trim().slice(0, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const colPath = `tenants/${tenantId}/receivables`;
        await addDoc(collection(db, colPath), {
          tenantId,
          ownerUid: ownerUid.trim(),
          description: cleanDesc,
          clientId: clientId.trim().slice(0, 128),
          clientName: (clientName.trim() || 'Cliente Avulso').slice(0, 120),
          freightId: '',
          freightCode: '',
          amount: num,
          dueDate: cleanDate,
          paidDate: recStatus === 'paid' ? todayISO() : '',
          paymentMethod,
          status: recStatus,
          notes: notes.trim().slice(0, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `tenants/${tenantId}/${tab}`);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSettle = async () => {
    if (!settlingRec || !ownerUid.trim()) return;
    const safeAmount = clampMoney(settlingRec.amount);
    if (safeAmount <= 0) return;

    setSaving(true);
    const batch = writeBatch(db);
    const recRef = doc(db, `tenants/${tenantId}/receivables`, settlingRec.id);
    const revRef = doc(collection(db, `tenants/${tenantId}/revenues`));
    const today = todayISO();

    batch.update(recRef, {
      status: 'paid',
      paidDate: today,
      paymentMethod: settleMethod,
      updatedAt: serverTimestamp(),
    });

    const settleDesc = `Recebimento: ${(settlingRec.description || 'Conta').trim()}`.slice(0, 160);

    batch.set(revRef, {
      tenantId,
      ownerUid: ownerUid.trim(),
      description: settleDesc,
      clientId: (settlingRec.clientId || '').trim().slice(0, 128),
      clientName: (settlingRec.clientName || '').trim().slice(0, 120),
      freightId: (settlingRec.freightId || '').trim().slice(0, 128),
      amount: safeAmount,
      date: today,
      paymentMethod: settleMethod,
      category: settlingRec.freightId ? 'frete' : 'outros',
      notes: 'Baixa automática de contas a receber.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      setSettlingRec(null);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `tenants/${tenantId}/receivables/${settlingRec.id}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (collectionName: string, id: string) => {
    const path = `tenants/${tenantId}/${collectionName}`;
    try {
      await deleteDoc(doc(db, path, id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${path}/${id}`);
    }
  };

  const totalRevenues = revenues.reduce((acc, r) => acc + r.amount, 0);
  const totalExpenses = generalExpenses.reduce((acc, e) => acc + e.amount, 0);
  const totalOpenReceivables = receivables
    .filter((r) => r.status !== 'paid')
    .reduce((acc, r) => acc + r.amount, 0);

  return (
    <div className="space-y-5">
      {/* Financial Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Contas a Receber em Aberto</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-neutral-950">
            {formatBRL(totalOpenReceivables)}
          </div>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Receitas Registradas</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-emerald-700">
            {formatBRL(totalRevenues)}
          </div>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Despesas Gerais</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-neutral-950">
            {formatBRL(totalExpenses)}
          </div>
        </div>
      </div>

      {/* Tabs + Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('receivables')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === 'receivables' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
            }`}
          >
            Contas a Receber
          </button>
          <button
            type="button"
            onClick={() => setTab('revenues')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === 'revenues' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
            }`}
          >
            Receitas
          </button>
          <button
            type="button"
            onClick={() => setTab('expenses')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === 'expenses' ? 'bg-white text-neutral-950 shadow-sm' : 'text-neutral-600'
            }`}
          >
            Despesas Gerais
          </button>
        </div>

        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {tab === 'receivables'
            ? 'Nova Conta a Receber'
            : tab === 'revenues'
            ? 'Nova Receita'
            : 'Nova Despesa Geral'}
        </button>
      </div>

      {/* Tab Content */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        {tab === 'receivables' && (
          receivables.length === 0 ? (
            <div className="p-10 text-center text-xs text-neutral-500">
              <Wallet className="w-7 h-7 text-neutral-300 mx-auto mb-2" />
              Nenhuma conta a receber lançada.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                    <th className="py-2.5 px-4">Descrição</th>
                    <th className="py-2.5 px-4">Cliente</th>
                    <th className="py-2.5 px-4">Vencimento</th>
                    <th className="py-2.5 px-4">Pagamento</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Valor</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {receivables.map((r) => {
                    const isOverdue = r.status !== 'paid' && r.dueDate < todayISO();
                    return (
                      <tr key={r.id} className="hover:bg-neutral-50/70">
                        <td className="py-3 px-4 font-semibold text-neutral-900">{r.description}</td>
                        <td className="py-3 px-4 text-neutral-700">{r.clientName}</td>
                        <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap">
                          {formatDateBR(r.dueDate)}
                        </td>
                        <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                          {PAYMENT_METHOD_LABELS[r.paymentMethod]}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              r.status === 'paid'
                                ? 'text-emerald-700'
                                : isOverdue
                                ? 'text-red-600'
                                : 'text-amber-700'
                            }`}
                          >
                            {r.status === 'paid' ? 'Pago' : isOverdue ? 'Atrasado' : 'Pendente'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-neutral-950">
                          {formatBRL(r.amount)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {r.status !== 'paid' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSettlingRec(r);
                                  setSettleMethod(r.paymentMethod);
                                }}
                                title="Confirmar recebimento"
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-md font-semibold"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Baixar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteItem('receivables', r.id)}
                              className="p-1.5 text-neutral-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'revenues' && (
          revenues.length === 0 ? (
            <div className="p-10 text-center text-xs text-neutral-500">
              Nenhuma receita registrada ainda.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Descrição</th>
                    <th className="py-2.5 px-4">Cliente</th>
                    <th className="py-2.5 px-4">Pagamento</th>
                    <th className="py-2.5 px-4 text-right">Valor</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {revenues.map((r) => (
                    <tr key={r.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap">
                        {formatDateBR(r.date)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-neutral-900">{r.description}</td>
                      <td className="py-3 px-4 text-neutral-700">{r.clientName || '-'}</td>
                      <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                        {PAYMENT_METHOD_LABELS[r.paymentMethod]}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">
                        {formatBRL(r.amount)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteItem('revenues', r.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'expenses' && (
          generalExpenses.length === 0 ? (
            <div className="p-10 text-center text-xs text-neutral-500">
              Nenhuma despesa geral registrada ainda.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Descrição</th>
                    <th className="py-2.5 px-4">Categoria</th>
                    <th className="py-2.5 px-4">Pagamento</th>
                    <th className="py-2.5 px-4">Situação</th>
                    <th className="py-2.5 px-4 text-right">Valor</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {generalExpenses.map((e) => (
                    <tr key={e.id} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4 font-mono text-neutral-600 whitespace-nowrap">
                        {formatDateBR(e.date)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-neutral-900">{e.description}</td>
                      <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                        {GENERAL_EXPENSE_CATEGORY_LABELS[e.category]}
                      </td>
                      <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                        {PAYMENT_METHOD_LABELS[e.paymentMethod]}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={e.status === 'paid' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {e.status === 'paid' ? 'Pago' : 'Pendente'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-neutral-950">
                        {formatBRL(e.amount)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteItem('generalExpenses', e.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Add Financial Item Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-md">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <h3 className="text-base font-bold text-neutral-950">
                {tab === 'receivables'
                  ? 'Nova Conta a Receber'
                  : tab === 'revenues'
                  ? 'Nova Receita'
                  : 'Nova Despesa Geral'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-neutral-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Descrição *</label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>

              {(tab === 'receivables' || tab === 'revenues') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Cliente Cadastrado</label>
                    <select
                      value={clientId}
                      onChange={(e) => {
                        setClientId(e.target.value);
                        const found = clients.find((c) => c.id === e.target.value);
                        if (found) setClientName(found.name);
                      }}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    >
                      <option value="">Opcional</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">
                      Nome do Cliente {tab === 'receivables' ? '*' : ''}
                    </label>
                    <input
                      type="text"
                      required={tab === 'receivables'}
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Valor (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    {tab === 'receivables' ? 'Vencimento *' : 'Data *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Pagamento</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                    <option value="transferencia">Transferência</option>
                  </select>
                </div>

                {tab === 'revenues' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Categoria</label>
                    <select
                      value={revCategory}
                      onChange={(e) => setRevCategory(e.target.value as RevenueCategory)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    >
                      <option value="frete">Frete</option>
                      <option value="servico_extra">Serviço Extra</option>
                      <option value="outros">Outros</option>
                    </select>
                  </div>
                )}

                {tab === 'expenses' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Categoria</label>
                    <select
                      value={expCategory}
                      onChange={(e) => setExpCategory(e.target.value as GeneralExpenseCategory)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    >
                      {Object.entries(GENERAL_EXPENSE_CATEGORY_LABELS).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {tab === 'receivables' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                    <select
                      value={recStatus}
                      onChange={(e) => setRecStatus(e.target.value as ReceivableStatus)}
                      className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                    >
                      <option value="pending">Pendente</option>
                      <option value="paid">Pago</option>
                      <option value="overdue">Atrasado</option>
                    </select>
                  </div>
                )}
              </div>

              {tab === 'expenses' && (
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Situação</label>
                  <select
                    value={expStatus}
                    onChange={(e) => setExpStatus(e.target.value as 'paid' | 'pending')}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="paid">Pago</option>
                    <option value="pending">Pendente</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Observações</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
                >
                  {saving ? 'Salvando...' : 'Salvar Lançamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settle Receivable Modal */}
      {settlingRec && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-950">Confirmar Recebimento</h3>
            <p className="text-xs text-neutral-600">
              Ao confirmar, <strong>{formatBRL(settlingRec.amount)}</strong> de{' '}
              <strong>{settlingRec.clientName}</strong> será baixado e lançado automaticamente em Receitas.
            </p>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Forma de Pagamento Recebida
              </label>
              <select
                value={settleMethod}
                onChange={(e) => setSettleMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
              >
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cartao">Cartão</option>
                <option value="transferencia">Transferência</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettlingRec(null)}
                className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmSettle()}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
              >
                {saving ? 'Confirmando...' : 'Confirmar Baixa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
