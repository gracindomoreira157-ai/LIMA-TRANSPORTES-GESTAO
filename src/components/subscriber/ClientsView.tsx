import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Pencil, Plus, Search, Trash2, Users, X } from 'lucide-react';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatBrazilianPhoneMask,
  normalizeCnpjDigits,
  validateCpfOrCnpj,
  type CnpjLookupResult,
} from '../../lib/brDocuments';
import {
  CnpjInfoCard,
  CpfLookupConsentBox,
  DocumentLookupField,
  QuickCepField,
} from '../common/DocumentCepTools';
import type { Client } from '../../types/domain';

interface ClientsViewProps {
  tenantId: string;
  ownerUid: string;
  clients: Client[];
}

export const ClientsView: React.FC<ClientsViewProps> = ({ tenantId, ownerUid, clients }) => {
  const { getIdToken } = useAuth();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Client | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [documentNum, setDocumentNum] = useState('');
  const [cepLookup, setCepLookup] = useState('');
  const [cnpjInfo, setCnpjInfo] = useState<CnpjLookupResult | null>(null);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [stateUf, setStateUf] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setName('');
    setDocumentNum('');
    setCepLookup('');
    setCnpjInfo(null);
    setPhone('');
    setEmail('');
    setCity('');
    setStateUf('');
    setAddress('');
    setNotes('');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (c: Client) => {
    setEditing(c);
    setFormError(null);
    setName(c.name);
    setDocumentNum(c.document || '');
    setCepLookup('');
    setCnpjInfo(null);
    setPhone(formatBrazilianPhoneMask(c.phone || ''));
    setEmail(c.email || '');
    setCity(c.city || '');
    setStateUf(c.state || '');
    setAddress(c.address || '');
    setNotes(c.notes || '');
    setActive(c.active);
    setModalOpen(true);
  };

  const handleCnpjFound = (data: CnpjLookupResult) => {
    setCnpjInfo(data);
    setName(data.legalName);
    if (data.phone) setPhone(formatBrazilianPhoneMask(data.phone));
    if (data.email) setEmail(data.email);
    if (data.city) setCity(data.city);
    if (data.state) setStateUf(data.state);
    if (data.cep) setCepLookup(data.cep);

    const formattedAddr = [
      data.street,
      data.number ? `nº ${data.number}` : '',
      data.complement,
      data.neighborhood,
      data.cep ? `CEP ${data.cep}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    if (formattedAddr) setAddress(formattedAddr);

    if (!notes.trim()) {
      const meta = [
        data.tradeName ? `Nome fantasia: ${data.tradeName}` : '',
        data.registrationStatus ? `Situação: ${data.registrationStatus}` : '',
        data.primaryCnae ? `CNAE: ${data.primaryCnae}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      if (meta) setNotes(meta);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (name.trim().length < 2) {
      setFormError('Informe o nome ou razão social do cliente.');
      return;
    }
    const docCheck = validateCpfOrCnpj(documentNum);
    if (!docCheck.valid) {
      setFormError(docCheck.error || 'CPF/CNPJ inválido.');
      return;
    }
    setSaving(true);
    const colPath = `tenants/${tenantId}/clients`;
    try {
      const payload = {
        name: name.trim().slice(0, 120),
        document: documentNum.trim().slice(0, 24),
        phone: phone.trim().slice(0, 32),
        email: email.trim().slice(0, 160),
        city: city.trim().slice(0, 80),
        state: stateUf.trim().toUpperCase().slice(0, 4),
        address: address.trim().slice(0, 200),
        notes: notes.trim().slice(0, 500),
        active,
        updatedAt: serverTimestamp(),
      };
      if (editing) {
        await updateDoc(doc(db, colPath, editing.id), payload);
      } else {
        await addDoc(collection(db, colPath), {
          ...payload,
          tenantId,
          ownerUid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (error) {
      handleFirestoreError(error, editing ? OperationType.UPDATE : OperationType.CREATE, colPath);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: Client) => {
    const colPath = `tenants/${tenantId}/clients`;
    try {
      await deleteDoc(doc(db, colPath, c.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${c.id}`);
    }
  };

  const filtered = clients.filter((c) => {
    const q = search.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      (c.document || '').toLowerCase().includes(q) ||
      (c.city || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente por nome, CNPJ/CPF ou cidade..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Novo Cliente
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Users className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">Nenhum cliente encontrado</h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Cadastre os embarcadores e empresas contratantes para agilizar orçamentos e fretes.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
          >
            Cadastrar Primeiro Cliente
          </button>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Cliente</th>
                  <th className="py-2.5 px-4">CPF / CNPJ</th>
                  <th className="py-2.5 px-4">Telefone</th>
                  <th className="py-2.5 px-4">Cidade / UF</th>
                  <th className="py-2.5 px-4">Situação</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-neutral-50/70">
                    <td className="py-3 px-4 font-semibold text-neutral-950">
                      <div>{c.name}</div>
                      {c.email && <div className="text-[11px] font-normal text-neutral-500">{c.email}</div>}
                    </td>
                    <td className="py-3 px-4 font-mono text-neutral-700 whitespace-nowrap">
                      {c.document || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-neutral-700 whitespace-nowrap">
                      {c.phone || '-'}
                    </td>
                    <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">
                      {c.city ? `${c.city}${c.state ? '/' + c.state : ''}` : '-'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={c.active ? 'text-emerald-700 font-semibold' : 'text-neutral-400 font-medium'}>
                        {c.active ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Editar cliente"
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(c)}
                          title="Excluir cliente"
                          className="p-1.5 text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200">
              <h3 className="text-base font-bold text-neutral-950">
                {editing ? 'Editar Cliente' : 'Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-neutral-400 hover:text-neutral-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DocumentLookupField
                  mode="cpf_or_cnpj"
                  label="CPF / CNPJ (consulta automática)"
                  value={documentNum}
                  onChangeValue={(masked) => {
                    setDocumentNum(masked);
                    if (masked.replace(/\D/g, '').length < 14) setCnpjInfo(null);
                  }}
                  onCnpjFound={handleCnpjFound}
                />
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">WhatsApp / Telefone</label>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={15}
                    value={phone}
                    onChange={(e) => setPhone(formatBrazilianPhoneMask(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <CpfLookupConsentBox
                cpf={/^\d{1,11}$/.test(normalizeCnpjDigits(documentNum)) ? documentNum : ''}
                getIdToken={getIdToken}
                onResult={(res) => {
                  if (res.name) setName(res.name);
                  if (res.phone && !phone.trim()) setPhone(formatBrazilianPhoneMask(res.phone));
                  if (res.email && !email.trim()) setEmail(res.email);
                  if (res.city && !city.trim()) setCity(res.city);
                  if (res.state && !stateUf.trim()) setStateUf(res.state);
                  if (res.cep && !cepLookup.trim()) setCepLookup(res.cep);
                  const composedAddr = [
                    res.street,
                    res.number ? `nº ${res.number}` : '',
                    res.neighborhood,
                    res.cep ? `CEP ${res.cep}` : '',
                  ]
                    .filter(Boolean)
                    .join(', ');
                  if (composedAddr && !address.trim()) setAddress(composedAddr);
                }}
              />

              <CnpjInfoCard data={cnpjInfo} />

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Nome / Razão Social *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <QuickCepField
                value={cepLookup}
                onChangeValue={setCepLookup}
                onAddressFound={(cepData) => {
                  if (cepData.city) setCity(cepData.city);
                  if (cepData.state) setStateUf(cepData.state);
                  const composed = [
                    cepData.street,
                    cepData.neighborhood ? `Bairro ${cepData.neighborhood}` : '',
                    cepData.cep ? `CEP ${cepData.cep}` : '',
                  ]
                    .filter(Boolean)
                    .join(' - ');
                  if (composed) setAddress(composed);
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Cidade</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">UF</label>
                  <input
                    type="text"
                    maxLength={2}
                    value={stateUf}
                    onChange={(e) => setStateUf(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">E-mail</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Endereço (Rua, número, bairro)</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Observações</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-neutral-800">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-neutral-300 text-emerald-600 focus:ring-emerald-600"
                />
                Cliente ativo para novos fretes e orçamentos
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Salvando...' : 'Salvar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
