import React, { useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Check, Mail, Pencil, Plus, Shield, Trash2, UserCheck, UserX, Users, X } from 'lucide-react';
import { OperationType, db, handleFirestoreError } from '../../lib/firebase';
import {
  DEFAULT_COMPANY_ADMIN_PERMISSIONS,
  DEFAULT_EMPLOYEE_PERMISSIONS,
} from '../../lib/rbac';
import {
  COMPANY_MODULE_LABELS,
  ROLE_LABELS,
  type CompanyInvite,
  type CompanyModuleKey,
  type CompanyPermissions,
  type Tenant,
  type TenantMember,
} from '../../types/domain';

interface TeamViewProps {
  tenant: Tenant;
  currentUid: string;
}

const MODULE_KEYS = Object.keys(COMPANY_MODULE_LABELS) as CompanyModuleKey[];

export const TeamView: React.FC<TeamViewProps> = ({ tenant, currentUid }) => {
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [invites, setInvites] = useState<CompanyInvite[]>([]);
  const [loading, setLoading] = useState(true);

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState<'COMPANY_ADMIN' | 'EMPLOYEE'>('EMPLOYEE');
  const [invPerms, setInvPerms] = useState<CompanyPermissions>({ ...DEFAULT_EMPLOYEE_PERMISSIONS });
  const [savingInvite, setSavingInvite] = useState(false);
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Edit member modal
  const [editingMember, setEditingMember] = useState<TenantMember | null>(null);
  const [editRole, setEditRole] = useState<'COMPANY_ADMIN' | 'EMPLOYEE'>('EMPLOYEE');
  const [editPerms, setEditPerms] = useState<CompanyPermissions>({ ...DEFAULT_EMPLOYEE_PERMISSIONS });
  const [editActive, setEditActive] = useState(true);
  const [savingMember, setSavingMember] = useState(false);

  useEffect(() => {
    const unsubMembers = onSnapshot(
      query(collection(db, 'tenants', tenant.id, 'members'), where('tenantId', '==', tenant.id)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as TenantMember);
        list.sort((a, b) => a.displayName.localeCompare(b.displayName));
        setMembers(list);
        setLoading(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `tenants/${tenant.id}/members`)
    );

    const unsubInvites = onSnapshot(
      query(collection(db, 'companyInvites'), where('tenantId', '==', tenant.id)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CompanyInvite, 'id'>),
        }));
        setInvites(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'companyInvites')
    );

    return () => {
      unsubMembers();
      unsubInvites();
    };
  }, [tenant.id]);

  const openInviteModal = () => {
    setInviteError(null);
    setInviteFeedback(null);
    setInvEmail('');
    setInvName('');
    setInvRole('EMPLOYEE');
    setInvPerms({ ...DEFAULT_EMPLOYEE_PERMISSIONS });
    setInviteOpen(true);
  };

  const handleInviteRoleChange = (nextRole: 'COMPANY_ADMIN' | 'EMPLOYEE') => {
    setInvRole(nextRole);
    setInvPerms(
      nextRole === 'COMPANY_ADMIN'
        ? { ...DEFAULT_COMPANY_ADMIN_PERMISSIONS }
        : { ...DEFAULT_EMPLOYEE_PERMISSIONS }
    );
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = invEmail.trim().toLowerCase();
    const cleanName = invName.trim();
    if (!cleanEmail.includes('@') || cleanName.length < 2) {
      setInviteError('Informe nome completo e e-mail válido.');
      return;
    }
    setSavingInvite(true);
    setInviteError(null);
    try {
      await addDoc(collection(db, 'companyInvites'), {
        tenantId: tenant.id,
        companyName: tenant.companyName.slice(0, 120),
        email: cleanEmail.slice(0, 160),
        displayName: cleanName.slice(0, 100),
        role: invRole,
        permissions: invPerms,
        status: 'pending',
        invitedByUid: currentUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setInviteOpen(false);
      setInviteFeedback(
        `Convite criado para ${cleanEmail}. Ao fazer login ou cadastro com este e-mail verificado, o usuário verá o convite para entrar na empresa.`
      );
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Erro ao gerar convite.');
    } finally {
      setSavingInvite(false);
    }
  };

  const handleRevokeInvite = async (invite: CompanyInvite) => {
    try {
      await updateDoc(doc(db, 'companyInvites', invite.id), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `companyInvites/${invite.id}`);
    }
  };

  const handleDeleteInvite = async (invite: CompanyInvite) => {
    try {
      await deleteDoc(doc(db, 'companyInvites', invite.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `companyInvites/${invite.id}`);
    }
  };

  const openEditMember = (member: TenantMember) => {
    if (member.role === 'COMPANY_OWNER') return;
    setEditingMember(member);
    setEditRole(member.role === 'COMPANY_ADMIN' ? 'COMPANY_ADMIN' : 'EMPLOYEE');
    setEditPerms({ ...member.permissions });
    setEditActive(member.active);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || editingMember.role === 'COMPANY_OWNER') return;
    setSavingMember(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.id, 'members', editingMember.uid), {
        role: editRole,
        permissions: editPerms,
        active: editActive,
        displayName: editingMember.displayName,
        updatedAt: serverTimestamp(),
      });
      setEditingMember(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `tenants/${tenant.id}/members/${editingMember.uid}`
      );
    } finally {
      setSavingMember(false);
    }
  };

  const pendingInvites = invites.filter((i) => i.status === 'pending');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-neutral-950">Equipe e Permissões da Empresa</h2>
          <p className="text-xs text-neutral-500">
            Convide administradores e funcionários com permissões individuais por módulo dentro do tenant{' '}
            <span className="font-mono">{tenant.id}</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={openInviteModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Convidar Funcionário / Admin
        </button>
      </div>

      {inviteFeedback && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
          {inviteFeedback}
        </div>
      )}

      {/* Members Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-bold text-neutral-950">Membros Ativos e Inativos ({members.length})</h3>
          </div>
        </div>
        {loading ? (
          <div className="p-8 text-center text-xs text-neutral-500">Carregando equipe...</div>
        ) : members.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Somente o proprietário está ativo no momento.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Nome / E-mail</th>
                  <th className="py-2.5 px-4">Papel</th>
                  <th className="py-2.5 px-4">Módulos Liberados</th>
                  <th className="py-2.5 px-4">Situação</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {members.map((m) => {
                  const enabledCount = MODULE_KEYS.filter((k) => m.permissions?.[k]).length;
                  return (
                    <tr key={m.uid} className="hover:bg-neutral-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-neutral-950">{m.displayName}</div>
                        <div className="text-[11px] text-neutral-500">{m.email}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-semibold text-neutral-900">
                          {ROLE_LABELS[m.role]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-neutral-600 tabular-nums">
                        {m.role === 'COMPANY_OWNER'
                          ? 'Acesso integral (Proprietário)'
                          : `${enabledCount} de ${MODULE_KEYS.length} módulos`}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {m.active ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <UserCheck className="w-3.5 h-3.5" />
                            Ativo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-600 font-semibold">
                            <UserX className="w-3.5 h-3.5" />
                            Suspenso
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {m.role !== 'COMPANY_OWNER' ? (
                          <button
                            type="button"
                            onClick={() => openEditMember(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-900 font-semibold rounded-md"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Permissões
                          </button>
                        ) : (
                          <span className="text-[11px] text-neutral-400">Conta Principal</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invites List */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center gap-2">
          <Mail className="w-4 h-4 text-neutral-700" />
          <h3 className="text-sm font-bold text-neutral-950">
            Convites Enviados ({pendingInvites.length} pendente{pendingInvites.length === 1 ? '' : 's'})
          </h3>
        </div>
        {invites.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Nenhum convite criado ainda.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Convidado</th>
                  <th className="py-2.5 px-4">Papel</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {invites.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-neutral-950">{inv.displayName}</div>
                      <div className="text-[11px] text-neutral-500">{inv.email}</div>
                    </td>
                    <td className="py-3 px-4">{ROLE_LABELS[inv.role]}</td>
                    <td className="py-3 px-4 font-semibold">
                      {inv.status === 'pending' ? (
                        <span className="text-amber-700">Aguardando aceite</span>
                      ) : inv.status === 'accepted' ? (
                        <span className="text-emerald-700">Aceito</span>
                      ) : (
                        <span className="text-neutral-500">Revogado</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {inv.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv)}
                            className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold rounded-md"
                          >
                            Revogar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteInvite(inv)}
                          className="p-1.5 text-neutral-500 hover:text-red-600 rounded-md"
                          title="Excluir registro de convite"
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
        )}
      </div>

      {/* Invite Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-700" />
                <h3 className="text-base font-bold text-neutral-950">Convidar Membro da Equipe</h3>
              </div>
              <button type="button" onClick={() => setInviteOpen(false)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            {inviteError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {inviteError}
              </div>
            )}

            <form onSubmit={handleSendInvite} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Nome *</label>
                  <input
                    type="text"
                    required
                    value={invName}
                    onChange={(e) => setInvName(e.target.value)}
                    placeholder="Ex.: Carlos Operações"
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">E-mail *</label>
                  <input
                    type="email"
                    required
                    value={invEmail}
                    onChange={(e) => setInvEmail(e.target.value)}
                    placeholder="carlos@empresa.com.br"
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Papel na Empresa</label>
                <select
                  value={invRole}
                  onChange={(e) =>
                    handleInviteRoleChange(e.target.value as 'COMPANY_ADMIN' | 'EMPLOYEE')
                  }
                  className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="EMPLOYEE">Funcionário (EMPLOYEE)</option>
                  <option value="COMPANY_ADMIN">Administrador da Empresa (COMPANY_ADMIN)</option>
                </select>
              </div>

              <div>
                <div className="text-xs font-semibold text-neutral-800 mb-2">
                  Permissões Individuais por Módulo
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {MODULE_KEYS.map((key) => {
                    const checked = invPerms[key];
                    return (
                      <label
                        key={key}
                        className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer ${
                          checked
                            ? 'border-emerald-600 bg-emerald-50/50 text-neutral-950'
                            : 'border-neutral-200 text-neutral-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setInvPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                          className="accent-emerald-600"
                        />
                        <span>{COMPANY_MODULE_LABELS[key]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingInvite}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                >
                  <Check className="w-3.5 h-3.5" />
                  {savingInvite ? 'Salvando...' : 'Gerar Convite'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Member Permissions Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  Editar Permissões — {editingMember.displayName}
                </h3>
                <p className="text-xs text-neutral-500">{editingMember.email}</p>
              </div>
              <button type="button" onClick={() => setEditingMember(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            <form onSubmit={handleSaveMember} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Papel</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as 'COMPANY_ADMIN' | 'EMPLOYEE')}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                  >
                    <option value="EMPLOYEE">Funcionário (EMPLOYEE)</option>
                    <option value="COMPANY_ADMIN">Administrador da Empresa (COMPANY_ADMIN)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Status de Acesso</label>
                  <select
                    value={editActive ? 'active' : 'suspended'}
                    onChange={(e) => setEditActive(e.target.value === 'active')}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                  >
                    <option value="active">Ativo na Empresa</option>
                    <option value="suspended">Suspenso (sem acesso)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {MODULE_KEYS.map((key) => (
                  <label
                    key={key}
                    className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer ${
                      editPerms[key]
                        ? 'border-emerald-600 bg-emerald-50/50 text-neutral-950'
                        : 'border-neutral-200 text-neutral-600'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(editPerms[key])}
                      onChange={(e) =>
                        setEditPerms((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="accent-emerald-600"
                    />
                    <span>{COMPANY_MODULE_LABELS[key]}</span>
                  </label>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="px-4 py-2 text-xs font-semibold text-neutral-600 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg"
                >
                  {savingMember ? 'Salvando...' : 'Salvar Permissões'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
