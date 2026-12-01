import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Pencil, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import { formatBrazilianPhoneMask } from '../../lib/brDocuments';
import {
  VEHICLE_STATUS_LABELS,
  type Plan,
  type Vehicle,
  type VehicleStatus,
  type VehicleType,
} from '../../types/domain';

interface VehiclesViewProps {
  tenantId: string;
  ownerUid: string;
  vehicles: Vehicle[];
  currentPlan?: Plan;
  onUpgradePlan: () => void;
}

const VEHICLE_TYPES: VehicleType[] = ['Truck', 'Carreta', 'Bitrem', 'VUC', 'Toco', 'Utilitário', 'Moto'];

export const VehiclesView: React.FC<VehiclesViewProps> = ({
  tenantId,
  ownerUid,
  vehicles,
  currentPlan,
  onUpgradePlan,
}) => {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [saving, setSaving] = useState(false);
  const [limitAlert, setLimitAlert] = useState<string | null>(null);

  const [plate, setPlate] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('2022');
  const [type, setType] = useState<VehicleType>('Truck');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [capacityKg, setCapacityKg] = useState('14000');
  const [status, setStatus] = useState<VehicleStatus>('available');
  const [notes, setNotes] = useState('');

  const maxVehicles = currentPlan?.maxVehicles ?? 999;
  const reachedLimit = vehicles.length >= maxVehicles;

  const openCreate = () => {
    if (reachedLimit) {
      setLimitAlert(
        `Seu plano ${currentPlan?.name || 'atual'} permite até ${maxVehicles} veículo(s). Faça upgrade para o Plano Profissional para cadastrar frota ilimitada.`
      );
      return;
    }
    setLimitAlert(null);
    setEditing(null);
    setPlate('');
    setBrand('');
    setModel('');
    setYear('2022');
    setType('Truck');
    setDriverName('');
    setDriverPhone('');
    setCapacityKg('14000');
    setStatus('available');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (v: Vehicle) => {
    setLimitAlert(null);
    setEditing(v);
    setPlate(v.plate);
    setBrand(v.brand || '');
    setModel(v.model);
    setYear(v.year ? String(v.year) : '2022');
    setType(v.type);
    setDriverName(v.driverName || '');
    setDriverPhone(formatBrazilianPhoneMask(v.driverPhone || ''));
    setCapacityKg(v.capacityKg ? String(v.capacityKg) : '0');
    setStatus(v.status);
    setNotes(v.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (plate.trim().length < 5 || model.trim().length < 1) return;
    setSaving(true);
    const colPath = `tenants/${tenantId}/vehicles`;
    try {
      const payload = {
        plate: plate.trim().toUpperCase().slice(0, 16),
        brand: brand.trim().slice(0, 60),
        model: model.trim().slice(0, 80),
        year: Math.min(2100, Math.max(1950, Number(year) || 2022)),
        type,
        driverName: driverName.trim().slice(0, 100),
        driverPhone: driverPhone.trim().slice(0, 32),
        capacityKg: Math.max(0, Number(capacityKg) || 0),
        status,
        notes: notes.trim().slice(0, 400),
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

  const handleDelete = async (v: Vehicle) => {
    const colPath = `tenants/${tenantId}/vehicles`;
    try {
      await deleteDoc(doc(db, colPath, v.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colPath}/${v.id}`);
    }
  };

  const filtered = vehicles.filter((v) => {
    const q = search.toLowerCase();
    return (
      v.plate.toLowerCase().includes(q) ||
      v.model.toLowerCase().includes(q) ||
      (v.driverName || '').toLowerCase().includes(q)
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
            placeholder="Buscar veículo por placa, modelo ou motorista..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-neutral-500 tabular-nums whitespace-nowrap">
            Frota: {vehicles.length}/{maxVehicles >= 900 ? 'Ilimitado' : maxVehicles}
          </span>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Novo Veículo
          </button>
        </div>
      </div>

      {limitAlert && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-amber-900">{limitAlert}</p>
          <button
            type="button"
            onClick={onUpgradePlan}
            className="px-3.5 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            Ver Plano Profissional
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center">
          <Truck className="w-8 h-8 text-neutral-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-neutral-900">Nenhum veículo cadastrado</h3>
          <p className="text-xs text-neutral-500 mt-1 mb-4">
            Cadastre caminhões, utilitários e motos da transportadora para vincular aos fretes.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
          >
            Cadastrar Primeiro Veículo
          </button>
        </div>
      ) : (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Placa</th>
                  <th className="py-2.5 px-4">Veículo</th>
                  <th className="py-2.5 px-4">Tipo</th>
                  <th className="py-2.5 px-4">Motorista</th>
                  <th className="py-2.5 px-4 text-right">Capacidade</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filtered.map((v) => (
                  <tr key={v.id} className="hover:bg-neutral-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-neutral-950 whitespace-nowrap">
                      {v.plate}
                    </td>
                    <td className="py-3 px-4 text-neutral-800">
                      <div className="font-semibold">
                        {v.brand ? `${v.brand} ${v.model}` : v.model}
                      </div>
                      {v.year && <div className="text-[11px] text-neutral-500">Ano {v.year}</div>}
                    </td>
                    <td className="py-3 px-4 text-neutral-700 whitespace-nowrap">{v.type}</td>
                    <td className="py-3 px-4 text-neutral-700">
                      <div>{v.driverName || '-'}</div>
                      {v.driverPhone && (
                        <div className="text-[11px] font-mono text-neutral-500">{v.driverPhone}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-neutral-700">
                      {v.capacityKg ? `${v.capacityKg.toLocaleString('pt-BR')} kg` : '-'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          v.status === 'available'
                            ? 'text-emerald-700'
                            : v.status === 'in_transit'
                            ? 'text-neutral-900'
                            : 'text-amber-700'
                        }`}
                      >
                        {VEHICLE_STATUS_LABELS[v.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(v)}
                          className="p-1.5 text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 rounded-md"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(v)}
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
                {editing ? 'Editar Veículo' : 'Novo Veículo'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-neutral-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Placa *</label>
                  <input
                    type="text"
                    required
                    value={plate}
                    onChange={(e) => setPlate(e.target.value.toUpperCase())}
                    placeholder="ABC-1D23"
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Tipo *</label>
                  <select
                    value={type}
                    onChange={(e) => {
                      const nextType = e.target.value as VehicleType;
                      setType(nextType);
                      if (!editing) {
                        if (nextType === 'Moto' && capacityKg === '14000') {
                          setCapacityKg('150');
                        } else if (nextType !== 'Moto' && capacityKg === '150') {
                          setCapacityKg('14000');
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {VEHICLE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Marca</label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder={type === 'Moto' ? 'Honda / Yamaha' : 'Volvo / Scania'}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Modelo *</label>
                  <input
                    type="text"
                    required
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={type === 'Moto' ? 'CG 160 / Fazer' : 'FH 540'}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Ano</label>
                  <input
                    type="number"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Motorista</label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Telefone Motorista</label>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={15}
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(formatBrazilianPhoneMask(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Capacidade (kg)</label>
                  <input
                    type="number"
                    min={0}
                    value={capacityKg}
                    onChange={(e) => setCapacityKg(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as VehicleStatus)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  >
                    <option value="available">Disponível</option>
                    <option value="in_transit">Em viagem</option>
                    <option value="maintenance">Manutenção</option>
                  </select>
                </div>
              </div>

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
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Salvando...' : 'Salvar Veículo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
