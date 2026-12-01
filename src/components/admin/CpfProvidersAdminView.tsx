import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

export type ProviderAuthType = 'bearer' | 'apikey' | 'mtls' | 'basic';

export interface ApiProviderPublicDto {
  id: string;
  nome: string;
  baseUrlMascarada: string;
  tokenDefinido: boolean;
  metodo: 'POST';
  authTipo: ProviderAuthType;
  pathTemplate: string;
  requestTemplate: Record<string, unknown>;
  responsePath: string;
  fieldMap: Record<string, string>;
  camposPermitidos: string[];
  ativo: boolean;
  criadoPor: string;
  criadoEm: string;
  atualizadoEm: string;
}

export interface AuditLogDto {
  id: string;
  providerId: string;
  providerNome: string;
  cpfHash: string;
  finalidade: string;
  status: number;
  criadoEm: string;
}

const ALLOWED_FIELD_OPTIONS: { key: string; label: string }[] = [
  { key: 'nome', label: 'Nome completo' },
  { key: 'cpf', label: 'CPF' },
  { key: 'dataNascimento', label: 'Data de nascimento' },
  { key: 'situacaoCadastral', label: 'Situação cadastral' },
  { key: 'telefone', label: 'Telefone / WhatsApp' },
  { key: 'email', label: 'E-mail' },
  { key: 'cep', label: 'CEP' },
  { key: 'logradouro', label: 'Logradouro' },
  { key: 'numero', label: 'Número' },
  { key: 'bairro', label: 'Bairro' },
  { key: 'cidade', label: 'Cidade' },
  { key: 'uf', label: 'UF' },
];

const DEFAULT_REQUEST_TEMPLATE = JSON.stringify({ cpf: '{{cpf}}' }, null, 2);
const DEFAULT_FIELD_MAP = JSON.stringify({ nome: 'NOME', dataNascimento: 'NASC' }, null, 2);

interface CpfProvidersAdminViewProps {
  getIdToken: () => Promise<string>;
}

export const CpfProvidersAdminView: React.FC<CpfProvidersAdminViewProps> = ({ getIdToken }) => {
  const [providers, setProviders] = useState<ApiProviderPublicDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [masterKeyConfigured, setMasterKeyConfigured] = useState<boolean | null>(null);
  const [saltConfigured, setSaltConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Testing state per provider
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; motivo?: string; status?: number }>>({});

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ApiProviderPublicDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Form fields
  const [nome, setNome] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [pathTemplate, setPathTemplate] = useState('/consulta');
  const [authTipo, setAuthTipo] = useState<ProviderAuthType>('bearer');
  const [authSegredo, setAuthSegredo] = useState('');
  const [responsePath, setResponsePath] = useState('dados[0]');
  const [requestTemplateText, setRequestTemplateText] = useState(DEFAULT_REQUEST_TEMPLATE);
  const [fieldMapText, setFieldMapText] = useState(DEFAULT_FIELD_MAP);
  const [camposPermitidos, setCamposPermitidos] = useState<string[]>(['nome', 'dataNascimento']);
  const [ativo, setAtivo] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/providers', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      const data = (await res.json()) as {
        providers?: ApiProviderPublicDto[];
        auditLogs?: AuditLogDto[];
        masterKeyConfigured?: boolean;
        saltConfigured?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao carregar provedores de CPF.');
      }
      setProviders(data.providers || []);
      setAuditLogs(data.auditLogs || []);
      setMasterKeyConfigured(Boolean(data.masterKeyConfigured));
      setSaltConfigured(Boolean(data.saltConfigured));
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Falha ao consultar provedores.',
      });
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreateModal = () => {
    setEditing(null);
    setFormError(null);
    setNome('');
    setBaseUrl('');
    setPathTemplate('/consulta');
    setAuthTipo('bearer');
    setAuthSegredo('');
    setResponsePath('dados[0]');
    setRequestTemplateText(DEFAULT_REQUEST_TEMPLATE);
    setFieldMapText(DEFAULT_FIELD_MAP);
    setCamposPermitidos(['nome', 'dataNascimento']);
    setAtivo(providers.length === 0);
    setModalOpen(true);
  };

  const openEditModal = (p: ApiProviderPublicDto) => {
    setEditing(p);
    setFormError(null);
    setNome(p.nome);
    setBaseUrl(''); // Never prefilled with raw URL; empty keeps existing ciphertext
    setPathTemplate(p.pathTemplate || '/consulta');
    setAuthTipo(p.authTipo);
    setAuthSegredo(''); // Never prefilled; empty keeps existing secret
    setResponsePath(p.responsePath || '');
    setRequestTemplateText(JSON.stringify(p.requestTemplate || { cpf: '{{cpf}}' }, null, 2));
    setFieldMapText(JSON.stringify(p.fieldMap || {}, null, 2));
    setCamposPermitidos(p.camposPermitidos || ['nome']);
    setAtivo(p.ativo);
    setModalOpen(true);
  };

  const toggleAllowedField = (key: string) => {
    setCamposPermitidos((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (nome.trim().length < 2) {
      setFormError('Informe o nome do provedor (ex.: SERPRO, Serasa).');
      return;
    }
    if (!editing && !baseUrl.trim()) {
      setFormError('Informe a URL base HTTPS do provedor.');
      return;
    }
    if (camposPermitidos.length === 0) {
      setFormError('Selecione ao menos um campo permitido na lista de minimização LGPD.');
      return;
    }

    let parsedRequestTemplate: Record<string, unknown>;
    try {
      const parsed = JSON.parse(requestTemplateText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Request Template deve ser um objeto JSON.');
      }
      parsedRequestTemplate = parsed as Record<string, unknown>;
    } catch {
      setFormError('Request Template inválido. Informe um JSON válido (ex.: {"cpf": "{{cpf}}"}).');
      return;
    }

    let parsedFieldMap: Record<string, string>;
    try {
      const parsed = JSON.parse(fieldMapText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Field Map deve ser um objeto JSON.');
      }
      parsedFieldMap = parsed as Record<string, string>;
    } catch {
      setFormError('Field Map inválido. Informe um JSON no formato {"nome": "NOME", "dataNascimento": "NASC"}.');
      return;
    }

    setSaving(true);
    try {
      const token = await getIdToken();
      const payload: Record<string, unknown> = {
        nome: nome.trim(),
        metodo: 'POST',
        authTipo,
        pathTemplate: pathTemplate.trim() || '/consulta',
        requestTemplate: parsedRequestTemplate,
        responsePath: responsePath.trim(),
        fieldMap: parsedFieldMap,
        camposPermitidos,
        ativo,
      };
      if (baseUrl.trim()) {
        payload.baseUrl = baseUrl.trim();
      }
      if (authSegredo.trim()) {
        payload.authSegredo = authSegredo.trim();
      }

      const url = editing ? `/api/admin/providers/${encodeURIComponent(editing.id)}` : '/api/admin/providers';
      const method = editing ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao salvar provedor.');
      }

      setModalOpen(false);
      setBanner({
        type: 'success',
        text: editing
          ? `Provedor "${nome.trim()}" atualizado com URL e segredo cifrados (AES-256-GCM).`
          : `Provedor "${nome.trim()}" cadastrado com sucesso.`,
      });
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar provedor.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: ApiProviderPublicDto) => {
    setBanner(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/admin/providers/${encodeURIComponent(p.id)}/ativar`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ativo: !p.ativo }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Não foi possível alterar o status.');
      setBanner({
        type: 'success',
        text: !p.ativo
          ? `Provedor "${p.nome}" ativado como motor padrão de consulta de CPF.`
          : `Provedor "${p.nome}" desativado.`,
      });
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao alterar status do provedor.',
      });
    }
  };

  const handleTest = async (p: ApiProviderPublicDto) => {
    setTestingId(p.id);
    setBanner(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/admin/providers/${encodeURIComponent(p.id)}/testar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { ok?: boolean; motivo?: string; status?: number };
      setTestResults((prev) => ({
        ...prev,
        [p.id]: { ok: Boolean(data.ok), motivo: data.motivo, status: data.status },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: {
          ok: false,
          motivo: err instanceof Error ? err.message : 'Erro de rede ao testar provedor.',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (p: ApiProviderPublicDto) => {
    setBanner(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/admin/providers/${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Erro ao excluir provedor.');
      setBanner({ type: 'success', text: `Provedor "${p.nome}" removido.` });
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Falha ao remover provedor.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            Configurações · Conformidade LGPD
          </div>
          <h2 className="text-lg font-bold text-neutral-950">Provedores de Consulta CPF</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Cadastre provedores oficiais (ex.: SERPRO, Serasa, Boa Vista) com URL e credenciais cifradas em AES-256-GCM, chamadas exclusivamente via POST e minimização de campos.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
          >
            <Plus className="w-4 h-4" />
            Novo Provedor
          </button>
        </div>
      </div>

      {masterKeyConfigured === false && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>Chave de ambiente em modo temporário:</strong> defina{' '}
            <span className="font-mono font-semibold">MASTER_KEY</span> e{' '}
            <span className="font-mono font-semibold">SALT_HASH</span> nas variáveis de ambiente do servidor (Settings &rarr; Secrets) para garantir persistência da criptografia AES-256-GCM entre reinicializações.
          </div>
        </div>
      )}

      {masterKeyConfigured === true && saltConfigured === true && (
        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            Criptografia <strong>AES-256-GCM</strong> (<span className="font-mono">MASTER_KEY</span>) e auditoria por hash (<span className="font-mono">SALT_HASH</span>) configuradas no servidor.
          </span>
        </div>
      )}

      {banner && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Providers List */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
            Provedores Cadastrados ({providers.length})
          </h3>
          <span className="text-[11px] text-neutral-500">
            GET nunca retorna URL real nem token — exibidos sempre mascarados
          </span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            Carregando provedores...
          </div>
        ) : providers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <KeyRound className="w-8 h-8 text-neutral-300 mx-auto" />
            <div className="text-sm font-bold text-neutral-900">Nenhum provedor de CPF configurado</div>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              Cadastre um provedor licenciado (SERPRO, Serasa, Boa Vista, etc.) com responsePath, fieldMap e lista de campos permitidos para habilitar o preenchimento automático de CPF.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 bg-neutral-950 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              Cadastrar Primeiro Provedor
            </button>
          </div>
        ) : (
          <div className="divide-y divide-neutral-200">
            {providers.map((p) => {
              const testRes = testResults[p.id];
              return (
                <div key={p.id} className="p-4 sm:p-5 space-y-3 hover:bg-neutral-50/50 transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-neutral-950">{p.nome}</span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                            p.ativo
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-neutral-100 text-neutral-600 border-neutral-200'
                          }`}
                        >
                          {p.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                        <span className="text-[11px] font-mono text-neutral-600 bg-neutral-100 px-2 py-0.5 rounded">
                          {p.metodo} {p.pathTemplate}
                        </span>
                        <span className="text-[11px] font-mono text-neutral-600 bg-neutral-100 px-2 py-0.5 rounded">
                          auth: {p.authTipo} · {p.tokenDefinido ? 'segredo definido' : 'sem segredo'}
                        </span>
                      </div>
                      <div className="text-xs text-neutral-600 font-mono flex flex-wrap gap-x-4 gap-y-1">
                        <span>URL: {p.baseUrlMascarada}</span>
                        <span>responsePath: {p.responsePath || '(raiz)'}</span>
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Campos permitidos (LGPD):{' '}
                        <span className="font-mono text-neutral-800">
                          {p.camposPermitidos.join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-neutral-700 bg-white border border-neutral-300 hover:bg-neutral-100 rounded-lg"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={testingId === p.id}
                        onClick={() => void handleTest(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg disabled:opacity-60"
                      >
                        {testingId === p.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        {testingId === p.id ? 'Testando...' : 'Testar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(p)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                          p.ativo
                            ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                            : 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        {p.ativo ? 'Desativar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(p)}
                        title="Excluir provedor"
                        className="p-1.5 text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {testRes && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                        testRes.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {testRes.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <span>
                        {testRes.ok
                          ? testRes.motivo || `Teste OK (HTTP ${testRes.status || 200}). Resposta ocultada por conformidade LGPD.`
                          : `Falha no teste: ${testRes.motivo || 'Erro desconhecido.'}`}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Audit Logs (LGPD — No PII) */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
            Auditoria de Consultas CPF (Sem Dados Pessoais — SHA-256 + Salt)
          </h3>
          <span className="text-[11px] font-mono text-neutral-500">Últimos {auditLogs.length} registros</span>
        </div>
        {auditLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-neutral-500">
            Nenhuma consulta registrada pelo motor configurável até o momento.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Data / Hora</th>
                  <th className="py-2.5 px-4">Provedor</th>
                  <th className="py-2.5 px-4">Finalidade</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">CPF Hash (SHA-256)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-neutral-50/70">
                    <td className="py-2.5 px-4 font-mono text-neutral-600 whitespace-nowrap">
                      {new Date(log.criadoEm).toLocaleString('pt-BR')}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-neutral-900">{log.providerNome}</td>
                    <td className="py-2.5 px-4 text-neutral-700">{log.finalidade}</td>
                    <td className="py-2.5 px-4 font-mono">
                      <span
                        className={
                          log.status >= 200 && log.status < 300
                            ? 'text-emerald-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                        }
                      >
                        HTTP {log.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-neutral-500">
                      {log.cpfHash.slice(0, 16)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-bold text-neutral-950">
                  {editing ? `Editar Provedor — ${editing.nome}` : 'Novo Provedor de Consulta CPF'}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  URL e segredo são cifrados com AES-256-GCM no servidor e nunca retornam em texto claro.
                </p>
              </div>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="w-5 h-5 text-neutral-400 hover:text-neutral-900" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Nome do Provedor *</label>
                  <input
                    type="text"
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: SERPRO, Serasa"
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Método (LGPD)</label>
                  <input
                    type="text"
                    readOnly
                    value="POST"
                    className="w-full px-3 py-2 text-sm font-mono bg-neutral-100 text-neutral-600 border border-neutral-200 rounded-lg cursor-not-allowed"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Path Template *</label>
                  <input
                    type="text"
                    required
                    value={pathTemplate}
                    onChange={(e) => setPathTemplate(e.target.value)}
                    placeholder="/consulta"
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  URL Base HTTPS {editing ? '(opcional — deixe vazio para manter a atual)' : '*'}
                </label>
                <input
                  type="url"
                  required={!editing}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={editing ? `•••• (${editing.baseUrlMascarada} — deixe vazio para manter)` : 'https://api.provedor-autorizado.com.br'}
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Autenticação</label>
                  <select
                    value={authTipo}
                    onChange={(e) => setAuthTipo(e.target.value as ProviderAuthType)}
                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="bearer">Bearer Token</option>
                    <option value="apikey">API Key (X-API-Key)</option>
                    <option value="basic">Basic Auth</option>
                    <option value="mtls">mTLS</option>
                  </select>
                </div>
                <div className="sm:col-span-8">
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Segredo / Token {editing ? '(deixe vazio para manter)' : ''}
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={authSegredo}
                    onChange={(e) => setAuthSegredo(e.target.value)}
                    placeholder="•••• (deixe vazio para manter)"
                    className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Response Path (caminho do objeto na resposta JSON)
                </label>
                <input
                  type="text"
                  value={responsePath}
                  onChange={(e) => setResponsePath(e.target.value)}
                  placeholder="Ex.: dados[0] ou result.customer (vazio para raiz)"
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Request Template (JSON com {'{{cpf}}'}) *
                  </label>
                  <textarea
                    rows={4}
                    value={requestTemplateText}
                    onChange={(e) => setRequestTemplateText(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Field Map (JSON interno &larr; externo) *
                  </label>
                  <textarea
                    rows={4}
                    value={fieldMapText}
                    onChange={(e) => setFieldMapText(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-neutral-700 mb-2">
                  Campos Permitidos (Minimização LGPD — somente os marcados serão retornados) *
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALLOWED_FIELD_OPTIONS.map((opt) => {
                    const checked = camposPermitidos.includes(opt.key);
                    return (
                      <label
                        key={opt.key}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950 font-medium'
                            : 'bg-white border-neutral-200 text-neutral-700 hover:bg-neutral-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAllowedField(opt.key)}
                          className="accent-emerald-600"
                        />
                        <span className="truncate">{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2.5 pt-1 text-xs font-semibold text-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ativo}
                  onChange={(e) => setAtivo(e.target.checked)}
                  className="accent-emerald-600 w-4 h-4"
                />
                <span>Ativar este provedor imediatamente para consultas automáticas de CPF</span>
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
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Provedor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
