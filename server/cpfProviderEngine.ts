import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isValidCpf, normalizeCpfDigits } from '../src/lib/brDocuments';
import {
  CPF_API_BASE_BACKOFF_MS,
  CPF_API_MAX_RETRIES,
  CPF_API_TIMEOUT_MS,
  isSafeHttpsEndpoint,
  maskCpfForLogs,
  normalizeBrazilianDate,
} from './cpfApiClient';
import { CryptoService, maskBaseUrl } from './cryptoService';

export type ProviderAuthType = 'bearer' | 'apikey' | 'mtls' | 'basic';

export const ALLOWED_INTERNAL_CPF_FIELDS = [
  'nome',
  'cpf',
  'dataNascimento',
  'situacaoCadastral',
  'telefone',
  'email',
  'cep',
  'logradouro',
  'numero',
  'bairro',
  'cidade',
  'uf',
] as const;

export type AllowedInternalCpfField = (typeof ALLOWED_INTERNAL_CPF_FIELDS)[number];

const ALLOWED_FIELD_SET = new Set<string>(ALLOWED_INTERNAL_CPF_FIELDS);
const BLOCKED_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SYNTHETIC_TEST_CPF = '52998224725';

export class CpfInvalidoError extends Error {
  public readonly statusCode = 400;
  public readonly code = 'CPF_INVALIDO';
  constructor(message = 'CPF inválido. Informe 11 dígitos válidos com dígitos verificadores corretos.') {
    super(message);
    this.name = 'CpfInvalidoError';
  }
}

export class CpfProvedorIndisponivelError extends Error {
  public readonly statusCode: number;
  public readonly code = 'CPF_PROVEDOR_INDISPONIVEL';
  constructor(
    message = 'Provedor de consulta de CPF indisponível no momento.',
    statusCode = 503
  ) {
    super(message);
    this.name = 'CpfProvedorIndisponivelError';
    this.statusCode = statusCode;
  }
}

export class CpfRespostaInvalidaError extends Error {
  public readonly statusCode = 502;
  public readonly code = 'CPF_RESPOSTA_INVALIDA';
  constructor(message = 'Resposta inválida ou fora do formato esperado pelo provedor de CPF.') {
    super(message);
    this.name = 'CpfRespostaInvalidaError';
  }
}

export interface ApiProviderRecord {
  id: string;
  nome: string;
  baseUrlCifrada: string;
  baseUrlMascarada: string;
  metodo: 'POST';
  authTipo: ProviderAuthType;
  authSegredoCif: string | null;
  pathTemplate: string;
  requestTemplate: Record<string, unknown>;
  responsePath: string;
  fieldMap: Record<string, string>;
  camposPermitidos: AllowedInternalCpfField[];
  ativo: boolean;
  criadoPor: string;
  criadoEm: string;
  atualizadoEm: string;
}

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
  camposPermitidos: AllowedInternalCpfField[];
  ativo: boolean;
  criadoPor: string;
  criadoEm: string;
  atualizadoEm: string;
}

export interface AuditLogRecord {
  id: string;
  providerId: string;
  providerNome: string;
  cpfHash: string;
  finalidade: string;
  status: number;
  criadoEm: string;
}

export interface CreateProviderInput {
  nome: string;
  baseUrl: string;
  metodo?: string;
  authTipo: ProviderAuthType;
  authSegredo?: string;
  pathTemplate?: string;
  requestTemplate?: Record<string, unknown>;
  responsePath?: string;
  fieldMap: Record<string, string>;
  camposPermitidos: string[];
  ativo?: boolean;
}

export interface UpdateProviderInput {
  nome?: string;
  baseUrl?: string;
  authTipo?: ProviderAuthType;
  authSegredo?: string;
  pathTemplate?: string;
  requestTemplate?: Record<string, unknown>;
  responsePath?: string;
  fieldMap?: Record<string, string>;
  camposPermitidos?: string[];
  ativo?: boolean;
}

export interface CpfProviderStore {
  listProviders(): Promise<ApiProviderRecord[]>;
  getProviderById(id: string): Promise<ApiProviderRecord | null>;
  getActiveProvider(): Promise<ApiProviderRecord | null>;
  saveProvider(record: ApiProviderRecord): Promise<void>;
  deleteProvider(id: string): Promise<boolean>;
  deactivateAllExcept(activeId: string): Promise<void>;
  appendAuditLog(log: AuditLogRecord): Promise<void>;
  listAuditLogs(limit?: number): Promise<AuditLogRecord[]>;
}

export function toPublicProviderDto(record: ApiProviderRecord): ApiProviderPublicDto {
  return {
    id: record.id,
    nome: record.nome,
    baseUrlMascarada: record.baseUrlMascarada,
    tokenDefinido: Boolean(record.authSegredoCif),
    metodo: 'POST',
    authTipo: record.authTipo,
    pathTemplate: record.pathTemplate,
    requestTemplate: record.requestTemplate,
    responsePath: record.responsePath,
    fieldMap: record.fieldMap,
    camposPermitidos: record.camposPermitidos,
    ativo: record.ativo,
    criadoPor: record.criadoPor,
    criadoEm: record.criadoEm,
    atualizadoEm: record.atualizadoEm,
  };
}

/**
 * Safely traverses nested JSON paths such as "dados[0]", "result.customer", "a.b[0].c", or "items.0".
 * Blocks prototype-pollution keys (__proto__, constructor, prototype).
 */
export function getByPath(obj: unknown, rawPath: string): unknown {
  const trimmed = (rawPath || '').trim();
  if (!trimmed || trimmed === '.' || trimmed === '$') {
    return obj;
  }
  const segments = trimmed.split(/[.[\]]+/).filter(Boolean);
  let current: unknown = obj;
  for (const seg of segments) {
    if (BLOCKED_PATH_KEYS.has(seg)) return undefined;
    if (current == null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, seg)) return undefined;
      current = record[seg];
    }
  }
  return current;
}

/**
 * Recursively builds a request body from a JSON template, replacing "{{cpf}}"
 * inside string values without risking JSON injection.
 */
export function buildRequestBody(template: unknown, normalizedCpfDigits: string): unknown {
  if (typeof template === 'string') {
    return template.replace(/\{\{cpf\}\}/g, normalizedCpfDigits);
  }
  if (Array.isArray(template)) {
    return template.map((item) => buildRequestBody(item, normalizedCpfDigits));
  }
  if (template && typeof template === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
      if (BLOCKED_PATH_KEYS.has(k)) continue;
      out[k] = buildRequestBody(v, normalizedCpfDigits);
    }
    return out;
  }
  return template;
}

function sanitizePathTemplate(raw?: string): string {
  const trimmed = (raw || '/consulta').trim();
  if (!trimmed) return '/consulta';
  if (trimmed.includes('..') || trimmed.includes('://') || trimmed.includes('?')) {
    throw new Error('pathTemplate inválido. Informe apenas o caminho da rota (ex.: /consulta), sem query string.');
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function sanitizeAuthType(raw?: string): ProviderAuthType {
  const lower = (raw || 'bearer').trim().toLowerCase();
  if (lower === 'bearer' || lower === 'apikey' || lower === 'mtls' || lower === 'basic') {
    return lower;
  }
  throw new Error('Tipo de autenticação inválido. Use bearer, apikey, mtls ou basic.');
}

function sanitizeCamposPermitidos(list: unknown): AllowedInternalCpfField[] {
  if (!Array.isArray(list)) {
    throw new Error('camposPermitidos deve ser uma lista de campos permitidos.');
  }
  const unique = new Set<AllowedInternalCpfField>();
  for (const item of list) {
    if (typeof item === 'string' && ALLOWED_FIELD_SET.has(item)) {
      unique.add(item as AllowedInternalCpfField);
    }
  }
  if (unique.size === 0) {
    throw new Error('Selecione ao menos um campo permitido na lista de minimização LGPD.');
  }
  return Array.from(unique);
}

function sanitizeFieldMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('fieldMap deve ser um objeto JSON no formato {"campoInterno": "campoExterno"}.');
  }
  const clean: Record<string, string> = {};
  for (const [internalKey, externalPath] of Object.entries(raw as Record<string, unknown>)) {
    if (BLOCKED_PATH_KEYS.has(internalKey)) continue;
    if (!ALLOWED_FIELD_SET.has(internalKey)) continue;
    if (typeof externalPath !== 'string' || !externalPath.trim()) continue;
    clean[internalKey] = externalPath.trim().slice(0, 120);
  }
  if (Object.keys(clean).length === 0) {
    throw new Error('fieldMap precisa mapear ao menos um campo interno válido (ex.: {"nome": "NOME"}).');
  }
  return clean;
}

function sanitizeRequestTemplate(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return { cpf: '{{cpf}}' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('requestTemplate deve ser um objeto JSON válido (ex.: {"cpf": "{{cpf}}"}).');
  }
  return raw as Record<string, unknown>;
}

function validateAndNormalizeBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsEndpoint(trimmed)) {
    throw new Error(
      'URL base inválida. Use apenas HTTPS externo (URLs HTTP ou endereços internos/privados são bloqueados).'
    );
  }
  const parsed = new URL(trimmed);
  if (parsed.search || parsed.username || parsed.password) {
    throw new Error('URL base não pode conter credenciais nem parâmetros na query string.');
  }
  return trimmed;
}

export class InMemoryCpfProviderStore implements CpfProviderStore {
  private providers = new Map<string, ApiProviderRecord>();
  private auditLogs: AuditLogRecord[] = [];

  async listProviders(): Promise<ApiProviderRecord[]> {
    return Array.from(this.providers.values()).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
  }

  async getProviderById(id: string): Promise<ApiProviderRecord | null> {
    return this.providers.get(id) ?? null;
  }

  async getActiveProvider(): Promise<ApiProviderRecord | null> {
    for (const p of this.providers.values()) {
      if (p.ativo) return p;
    }
    return null;
  }

  async saveProvider(record: ApiProviderRecord): Promise<void> {
    this.providers.set(record.id, { ...record });
  }

  async deleteProvider(id: string): Promise<boolean> {
    return this.providers.delete(id);
  }

  async deactivateAllExcept(activeId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const [id, rec] of this.providers.entries()) {
      if (id !== activeId && rec.ativo) {
        this.providers.set(id, { ...rec, ativo: false, atualizadoEm: now });
      }
    }
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    this.auditLogs.unshift(log);
    if (this.auditLogs.length > 500) {
      this.auditLogs.length = 500;
    }
  }

  async listAuditLogs(limit = 50): Promise<AuditLogRecord[]> {
    return this.auditLogs.slice(0, Math.max(1, Math.min(200, limit)));
  }
}

interface PersistedEnvelope {
  providers: ApiProviderRecord[];
  auditLogs: AuditLogRecord[];
}

/**
 * Server-only encrypted persistence store: stores ONLY AES-256-GCM ciphertext
 * (baseUrlCifrada, authSegredoCif) and salted SHA-256 cpfHash audit logs.
 */
export class EncryptedFileCpfProviderStore implements CpfProviderStore {
  private readonly filePath: string;
  private cache: PersistedEnvelope | null = null;

  constructor(filePath?: string) {
    const baseDir = path.resolve(process.cwd(), '.data');
    const resolved = path.resolve(
      filePath || process.env.CPF_PROVIDERS_STORE_PATH || path.join(baseDir, 'cpf_providers.enc.json')
    );
    // Ensure store path never points into public/ or src/
    const publicDir = path.resolve(process.cwd(), 'public') + path.sep;
    const srcDir = path.resolve(process.cwd(), 'src') + path.sep;
    if (resolved.startsWith(publicDir) || resolved.startsWith(srcDir)) {
      throw new Error('CPF_PROVIDERS_STORE_PATH não pode apontar para diretórios públicos ou src/.');
    }
    this.filePath = resolved;
  }

  private load(): PersistedEnvelope {
    if (this.cache) return this.cache;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedEnvelope>;
        this.cache = {
          providers: Array.isArray(parsed.providers) ? parsed.providers : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        };
        return this.cache;
      }
    } catch {
      // Corrupt or unreadable file initializes empty state cleanly
    }
    this.cache = { providers: [], auditLogs: [] };
    return this.cache;
  }

  private persist(): void {
    const state = this.load();
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  async listProviders(): Promise<ApiProviderRecord[]> {
    return [...this.load().providers].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
  }

  async getProviderById(id: string): Promise<ApiProviderRecord | null> {
    return this.load().providers.find((p) => p.id === id) ?? null;
  }

  async getActiveProvider(): Promise<ApiProviderRecord | null> {
    return this.load().providers.find((p) => p.ativo) ?? null;
  }

  async saveProvider(record: ApiProviderRecord): Promise<void> {
    const state = this.load();
    const idx = state.providers.findIndex((p) => p.id === record.id);
    if (idx >= 0) {
      state.providers[idx] = { ...record };
    } else {
      state.providers.push({ ...record });
    }
    this.persist();
  }

  async deleteProvider(id: string): Promise<boolean> {
    const state = this.load();
    const before = state.providers.length;
    state.providers = state.providers.filter((p) => p.id !== id);
    if (state.providers.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  async deactivateAllExcept(activeId: string): Promise<void> {
    const state = this.load();
    const now = new Date().toISOString();
    let changed = false;
    for (const p of state.providers) {
      if (p.id !== activeId && p.ativo) {
        p.ativo = false;
        p.atualizadoEm = now;
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  async appendAuditLog(log: AuditLogRecord): Promise<void> {
    const state = this.load();
    state.auditLogs.unshift(log);
    if (state.auditLogs.length > 500) {
      state.auditLogs.length = 500;
    }
    this.persist();
  }

  async listAuditLogs(limit = 50): Promise<AuditLogRecord[]> {
    return this.load().auditLogs.slice(0, Math.max(1, Math.min(200, limit)));
  }
}

export interface CpfProviderServiceOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: (message: string) => void;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CpfProviderService {
  private readonly store: CpfProviderStore;
  public readonly crypto: CryptoService;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly logger?: (message: string) => void;

  constructor(
    store: CpfProviderStore,
    cryptoService: CryptoService,
    options?: CpfProviderServiceOptions
  ) {
    this.store = store;
    this.crypto = cryptoService;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? CPF_API_TIMEOUT_MS;
    this.maxRetries = Math.max(0, options?.maxRetries ?? CPF_API_MAX_RETRIES);
    this.baseBackoffMs = Math.max(0, options?.baseBackoffMs ?? CPF_API_BASE_BACKOFF_MS);
    this.sleepImpl = options?.sleepImpl ?? defaultSleep;
    this.logger = options?.logger;
  }

  async hasActiveProvider(): Promise<boolean> {
    return Boolean(await this.store.getActiveProvider());
  }

  async listProviders(): Promise<ApiProviderPublicDto[]> {
    const rows = await this.store.listProviders();
    return rows.map(toPublicProviderDto);
  }

  async listAuditLogs(limit = 50): Promise<AuditLogRecord[]> {
    return this.store.listAuditLogs(limit);
  }

  async createProvider(input: CreateProviderInput, criadoPor: string): Promise<ApiProviderPublicDto> {
    const nome = (input.nome || '').trim().slice(0, 80);
    if (nome.length < 2) {
      throw new Error('Informe um nome válido para o provedor (mínimo 2 caracteres).');
    }

    if (input.metodo && input.metodo.toUpperCase() !== 'POST') {
      throw new Error('Por conformidade LGPD, provedores de CPF só podem usar método POST (nunca GET).');
    }

    const baseUrl = validateAndNormalizeBaseUrl(input.baseUrl);
    const authTipo = sanitizeAuthType(input.authTipo);
    const pathTemplate = sanitizePathTemplate(input.pathTemplate);
    const requestTemplate = sanitizeRequestTemplate(input.requestTemplate);
    const responsePath = (input.responsePath || '').trim().slice(0, 120);
    const fieldMap = sanitizeFieldMap(input.fieldMap);
    const camposPermitidos = sanitizeCamposPermitidos(input.camposPermitidos);
    const rawSecret = (input.authSegredo || '').trim();
    const ativo = Boolean(input.ativo);

    const now = new Date().toISOString();
    const id = `prv_${crypto.randomBytes(8).toString('hex')}`;

    const record: ApiProviderRecord = {
      id,
      nome,
      baseUrlCifrada: this.crypto.encrypt(baseUrl),
      baseUrlMascarada: maskBaseUrl(baseUrl),
      metodo: 'POST',
      authTipo,
      authSegredoCif: rawSecret ? this.crypto.encrypt(rawSecret) : null,
      pathTemplate,
      requestTemplate,
      responsePath,
      fieldMap,
      camposPermitidos,
      ativo,
      criadoPor: (criadoPor || 'superadmin').trim().slice(0, 160),
      criadoEm: now,
      atualizadoEm: now,
    };

    if (ativo) {
      await this.store.deactivateAllExcept(id);
    }
    await this.store.saveProvider(record);
    return toPublicProviderDto(record);
  }

  async updateProvider(id: string, input: UpdateProviderInput): Promise<ApiProviderPublicDto | null> {
    const existing = await this.store.getProviderById(id);
    if (!existing) return null;

    const updated: ApiProviderRecord = { ...existing };

    if (typeof input.nome === 'string') {
      const nome = input.nome.trim().slice(0, 80);
      if (nome.length < 2) throw new Error('Nome do provedor deve ter ao menos 2 caracteres.');
      updated.nome = nome;
    }

    // Empty baseUrl keeps the existing encrypted URL
    if (typeof input.baseUrl === 'string' && input.baseUrl.trim() !== '') {
      const cleanUrl = validateAndNormalizeBaseUrl(input.baseUrl);
      updated.baseUrlCifrada = this.crypto.encrypt(cleanUrl);
      updated.baseUrlMascarada = maskBaseUrl(cleanUrl);
    }

    if (typeof input.authTipo === 'string') {
      updated.authTipo = sanitizeAuthType(input.authTipo);
    }

    // Empty authSegredo keeps the existing encrypted secret
    if (typeof input.authSegredo === 'string' && input.authSegredo.trim() !== '') {
      updated.authSegredoCif = this.crypto.encrypt(input.authSegredo.trim());
    }

    if (typeof input.pathTemplate === 'string') {
      updated.pathTemplate = sanitizePathTemplate(input.pathTemplate);
    }

    if (input.requestTemplate !== undefined) {
      updated.requestTemplate = sanitizeRequestTemplate(input.requestTemplate);
    }

    if (typeof input.responsePath === 'string') {
      updated.responsePath = input.responsePath.trim().slice(0, 120);
    }

    if (input.fieldMap !== undefined) {
      updated.fieldMap = sanitizeFieldMap(input.fieldMap);
    }

    if (input.camposPermitidos !== undefined) {
      updated.camposPermitidos = sanitizeCamposPermitidos(input.camposPermitidos);
    }

    if (typeof input.ativo === 'boolean') {
      updated.ativo = input.ativo;
      if (updated.ativo) {
        await this.store.deactivateAllExcept(id);
      }
    }

    updated.metodo = 'POST';
    updated.atualizadoEm = new Date().toISOString();

    await this.store.saveProvider(updated);
    return toPublicProviderDto(updated);
  }

  async setProviderActive(id: string, ativo: boolean): Promise<ApiProviderPublicDto | null> {
    const existing = await this.store.getProviderById(id);
    if (!existing) return null;

    if (ativo) {
      await this.store.deactivateAllExcept(id);
    }

    const updated: ApiProviderRecord = {
      ...existing,
      ativo,
      atualizadoEm: new Date().toISOString(),
    };
    await this.store.saveProvider(updated);
    return toPublicProviderDto(updated);
  }

  async deleteProvider(id: string): Promise<boolean> {
    return this.store.deleteProvider(id);
  }

  private buildAuthHeaders(authTipo: ProviderAuthType, secret: string | null): Record<string, string> {
    if (!secret) return {};
    if (authTipo === 'bearer') return { Authorization: `Bearer ${secret}` };
    if (authTipo === 'apikey') return { 'X-API-Key': secret };
    if (authTipo === 'basic') {
      const encoded = secret.includes(':') ? Buffer.from(secret, 'utf8').toString('base64') : secret;
      return { Authorization: `Basic ${encoded}` };
    }
    return {};
  }

  private async executeProviderRequest(
    provider: ApiProviderRecord,
    normalizedCpf: string
  ): Promise<{ httpStatus: number; json: unknown }> {
    let baseUrl: string;
    let secret: string | null = null;
    try {
      baseUrl = this.crypto.decrypt(provider.baseUrlCifrada);
      secret = provider.authSegredoCif ? this.crypto.decrypt(provider.authSegredoCif) : null;
    } catch {
      throw new CpfProvedorIndisponivelError(
        'Não foi possível decifrar a configuração do provedor (verifique MASTER_KEY).',
        500
      );
    }

    const fullUrl = `${baseUrl.replace(/\/+$/, '')}${provider.pathTemplate}`;
    if (!isSafeHttpsEndpoint(fullUrl)) {
      throw new CpfProvedorIndisponivelError('Endpoint configurado do provedor bloqueado por segurança.', 500);
    }

    const bodyPayload = buildRequestBody(provider.requestTemplate, normalizedCpf);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'LimaTransportesGestao/1.0',
      ...this.buildAuthHeaders(provider.authTipo, secret),
    };

    let lastResponse: Response | null = null;
    let lastWasTimeout = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        // Strictly POST (never GET for CPF)
        const res = await this.fetchImpl(fullUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        lastResponse = res;

        // Never retry 4xx
        if (res.status >= 400 && res.status < 500) {
          break;
        }

        if (res.ok) {
          break;
        }

        // Retry 5xx with exponential backoff (log only masked CPF, never URL/token/body)
        if (res.status >= 500 && res.status <= 599 && attempt < this.maxRetries) {
          const delay = this.baseBackoffMs * Math.pow(2, attempt);
          this.logger?.(
            `[cpf-provider] HTTP ${res.status} no provedor ${provider.id} para CPF ${maskCpfForLogs(normalizedCpf)} — tentativa ${attempt + 1}/${this.maxRetries + 1}.`
          );
          await this.sleepImpl(delay);
          continue;
        }
        break;
      } catch (err) {
        const errName = (err as { name?: string })?.name || '';
        lastWasTimeout = errName === 'TimeoutError' || errName === 'AbortError';
        lastResponse = null;

        if (attempt < this.maxRetries) {
          const delay = this.baseBackoffMs * Math.pow(2, attempt);
          this.logger?.(
            `[cpf-provider] ${lastWasTimeout ? 'Timeout' : 'Erro de conexão'} no provedor ${provider.id} para CPF ${maskCpfForLogs(normalizedCpf)} — tentativa ${attempt + 1}/${this.maxRetries + 1}.`
          );
          await this.sleepImpl(delay);
          continue;
        }
      }
    }

    if (!lastResponse) {
      throw new CpfProvedorIndisponivelError(
        lastWasTimeout
          ? 'Tempo limite excedido (10s) ao consultar o provedor de CPF.'
          : 'Não foi possível conectar ao provedor de CPF configurado.',
        lastWasTimeout ? 504 : 502
      );
    }

    if (lastResponse.status === 404) {
      return { httpStatus: 404, json: null };
    }
    if (lastResponse.status === 400 || lastResponse.status === 422) {
      throw new CpfInvalidoError('CPF rejeitado pelo provedor cadastrado.');
    }
    if (lastResponse.status === 401 || lastResponse.status === 403) {
      throw new CpfProvedorIndisponivelError(
        'Falha de autenticação no provedor de CPF configurado.',
        502
      );
    }
    if (lastResponse.status === 429) {
      throw new CpfProvedorIndisponivelError(
        'Limite de requisições atingido no provedor de CPF.',
        429
      );
    }
    if (!lastResponse.ok) {
      throw new CpfProvedorIndisponivelError(
        'Provedor de consulta de CPF retornou indisponibilidade temporária.',
        502
      );
    }

    try {
      const json = await lastResponse.json();
      return { httpStatus: lastResponse.status, json };
    } catch {
      throw new CpfRespostaInvalidaError('Provedor de CPF retornou resposta que não é JSON válido.');
    }
  }

  /**
   * Executes a CPF consultation using the active configurable provider,
   * applying validation, POST-only request, responsePath extraction, fieldMap mapping,
   * camposPermitidos LGPD minimization, and non-PII salted SHA-256 audit logging.
   */
  async consultar(
    cpf: string,
    finalidade: string
  ): Promise<{
    providerId: string;
    providerNome: string;
    status: number;
    found: boolean;
    dados: Partial<Record<AllowedInternalCpfField, string>>;
  }> {
    // 1. Validate CPF BEFORE any DB/HTTP call
    const cpfLimpo = normalizeCpfDigits(cpf);
    if (cpfLimpo.length !== 11 || !isValidCpf(cpfLimpo)) {
      throw new CpfInvalidoError();
    }

    // 2. Resolve active provider
    const provider = await this.store.getActiveProvider();
    if (!provider) {
      throw new CpfProvedorIndisponivelError('Nenhum provedor de CPF ativo configurado.');
    }

    const safeFinalidade = (finalidade || 'cadastro_cliente').trim().slice(0, 120);
    const cpfHash = this.crypto.hashCpf(cpfLimpo);

    let httpStatus = 500;
    try {
      const result = await this.executeProviderRequest(provider, cpfLimpo);
      httpStatus = result.httpStatus;

      if (httpStatus === 404) {
        await this.store.appendAuditLog({
          id: `aud_${crypto.randomBytes(8).toString('hex')}`,
          providerId: provider.id,
          providerNome: provider.nome,
          cpfHash,
          finalidade: safeFinalidade,
          status: 404,
          criadoEm: new Date().toISOString(),
        });
        return {
          providerId: provider.id,
          providerNome: provider.nome,
          status: 404,
          found: false,
          dados: {},
        };
      }

      const objeto = getByPath(result.json, provider.responsePath);
      if (!objeto || typeof objeto !== 'object') {
        throw new CpfRespostaInvalidaError(
          'Objeto de retorno não encontrado no responsePath configurado.'
        );
      }

      // Apply fieldMap filtered strictly by camposPermitidos (LGPD data minimization)
      const allowedSet = new Set<string>(provider.camposPermitidos);
      const mapeado: Partial<Record<AllowedInternalCpfField, string>> = {};

      for (const [interno, externo] of Object.entries(provider.fieldMap)) {
        if (!allowedSet.has(interno) || !ALLOWED_FIELD_SET.has(interno)) continue;
        const rawVal = getByPath(objeto, externo);
        if (rawVal === null || rawVal === undefined) continue;

        let strVal = String(rawVal).trim();
        if (!strVal) continue;

        if (interno === 'dataNascimento') {
          const normalizedDate = normalizeBrazilianDate(strVal);
          if (!normalizedDate) continue;
          strVal = normalizedDate;
        } else if (interno === 'uf') {
          strVal = strVal.toUpperCase().slice(0, 2);
        } else {
          strVal = strVal.slice(0, 200);
        }

        mapeado[interno as AllowedInternalCpfField] = strVal;
      }

      // Non-PII Audit Log (only salted SHA-256 hash)
      await this.store.appendAuditLog({
        id: `aud_${crypto.randomBytes(8).toString('hex')}`,
        providerId: provider.id,
        providerNome: provider.nome,
        cpfHash,
        finalidade: safeFinalidade,
        status: httpStatus,
        criadoEm: new Date().toISOString(),
      });

      return {
        providerId: provider.id,
        providerNome: provider.nome,
        status: 200,
        found: Object.keys(mapeado).length > 0,
        dados: mapeado,
      };
    } catch (err) {
      const errStatus =
        err instanceof CpfProvedorIndisponivelError ||
        err instanceof CpfRespostaInvalidaError ||
        err instanceof CpfInvalidoError
          ? err.statusCode
          : 502;
      await this.store.appendAuditLog({
        id: `aud_${crypto.randomBytes(8).toString('hex')}`,
        providerId: provider.id,
        providerNome: provider.nome,
        cpfHash,
        finalidade: safeFinalidade,
        status: errStatus,
        criadoEm: new Date().toISOString(),
      });
      throw err;
    }
  }

  /**
   * Tests a specific provider with a synthetic valid CPF and returns ONLY { ok: true }
   * or { ok: false, motivo } — never exposing raw response body, URL, or credentials.
   */
  async testarProvider(id: string): Promise<{ ok: boolean; status?: number; motivo?: string }> {
    const provider = await this.store.getProviderById(id);
    if (!provider) {
      return { ok: false, motivo: 'Provedor não encontrado.' };
    }

    try {
      const res = await this.executeProviderRequest(provider, SYNTHETIC_TEST_CPF);
      if (res.httpStatus === 404) {
        return {
          ok: true,
          status: 404,
          motivo: 'Conectividade e autenticação OK (CPF de teste não consta na base, HTTP 404).',
        };
      }
      const objeto = getByPath(res.json, provider.responsePath);
      if (!objeto || typeof objeto !== 'object') {
        return {
          ok: false,
          status: res.httpStatus,
          motivo: `API respondeu HTTP ${res.httpStatus}, mas o responsePath "${provider.responsePath || '.'}" não retornou um objeto.`,
        };
      }
      return { ok: true, status: res.httpStatus };
    } catch (err) {
      const motivo =
        err instanceof Error ? err.message : 'Falha ao conectar ou validar resposta do provedor.';
      return { ok: false, motivo };
    }
  }
}
