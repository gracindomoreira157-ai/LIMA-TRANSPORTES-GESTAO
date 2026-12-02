import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Calculator, DollarSign, FileText, Truck, Users } from 'lucide-react';
import { computeMovingBudgetDashboardMetrics } from '../../lib/movingBudgets';
import {
  FREIGHT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  abbreviateAddress,
  formatBRL,
  formatDateBR,
  type Client,
  type Freight,
  type FreightExpense,
  type GeneralExpense,
  type MovingBudget,
  type MovingBudgetExpense,
  type Quote,
  type Receivable,
  type Revenue,
  type Vehicle,
} from '../../types/domain';

interface DashboardViewProps {
  freights: Freight[];
  freightExpenses: FreightExpense[];
  revenues: Revenue[];
  generalExpenses: GeneralExpense[];
  receivables: Receivable[];
  clients: Client[];
  vehicles: Vehicle[];
  quotes?: Quote[];
  movingBudgets?: MovingBudget[];
  movingBudgetExpenses?: MovingBudgetExpense[];
  canAccessMovingBudgets?: boolean;
  onNavigate: (tab: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  freights,
  freightExpenses,
  revenues,
  generalExpenses,
  receivables,
  clients,
  vehicles,
  quotes = [],
  movingBudgets = [],
  movingBudgetExpenses = [],
  canAccessMovingBudgets = false,
  onNavigate,
}) => {
  const activeFreights = freights.filter((f) => f.status !== 'cancelled');
  const totalFreightRevenue = activeFreights.reduce((acc, f) => acc + f.freightValue, 0);
  const totalFreightExpenses = activeFreights.reduce((acc, f) => acc + f.totalExpenses, 0);
  const totalFreightProfit = totalFreightRevenue - totalFreightExpenses;

  const extraRevenues = revenues
    .filter((r) => !r.freightId)
    .reduce((acc, r) => acc + r.amount, 0);
  const totalGeneralExpenses = generalExpenses.reduce((acc, e) => acc + e.amount, 0);
  const netCompanyResult = totalFreightProfit + extraRevenues - totalGeneralExpenses;

  const openReceivables = receivables
    .filter((r) => r.status !== 'paid')
    .reduce((acc, r) => acc + r.amount, 0);

  // Build monthly chart data from freights + general expenses + extra revenues
  const monthMap = new Map<string, { month: string; receitas: number; despesas: number; lucro: number }>();

  const addToMonth = (dateStr: string, rev: number, exp: number) => {
    const key = (dateStr || new Date().toISOString()).slice(0, 7);
    const current = monthMap.get(key) || { month: key, receitas: 0, despesas: 0, lucro: 0 };
    current.receitas += rev;
    current.despesas += exp;
    current.lucro = current.receitas - current.despesas;
    monthMap.set(key, current);
  };

  activeFreights.forEach((f) => addToMonth(f.departureDate, f.freightValue, f.totalExpenses));
  generalExpenses.forEach((g) => addToMonth(g.date, 0, g.amount));
  revenues
    .filter((r) => !r.freightId)
    .forEach((r) => addToMonth(r.date, r.amount, 0));

  const chartData = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6)
    .map((item) => ({
      ...item,
      label: item.month.split('-').reverse().join('/'),
    }));

  const recentFreights = freights.slice(0, 5);
  const pendingReceivables = receivables.filter((r) => r.status !== 'paid').slice(0, 5);
  const activeVehicles = vehicles.filter((v) => v.status !== 'maintenance').length;
  const movingMetrics = computeMovingBudgetDashboardMetrics(movingBudgets, movingBudgetExpenses);

  // Freight Quotes KPIs (isolated in dedicated Indicadores de Orçamentos de Fretes panel)
  const approvedAndConvertedQuotes = quotes.filter(
    (q) => q.status === 'approved' || q.status === 'converted'
  );
  const quotesApprovedRevenue = approvedAndConvertedQuotes.reduce(
    (acc, q) => acc + (Number(q.freightPrice) || 0),
    0
  );
  const quotesApprovedCost = approvedAndConvertedQuotes.reduce(
    (acc, q) => acc + (Number(q.estimatedCost) || 0),
    0
  );
  const quotesApprovedProfit = quotesApprovedRevenue - quotesApprovedCost;
  const quotesAverageMargin =
    quotesApprovedRevenue > 0 ? (quotesApprovedProfit / quotesApprovedRevenue) * 100 : 0;
  const quotesSentCount = quotes.filter((q) => q.status === 'sent').length;
  const quotesRejectedCount = quotes.filter((q) => q.status === 'rejected').length;

  return (
    <div className="space-y-6">
      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Faturamento em Fretes</span>
            <Truck className="w-4 h-4 text-neutral-400" />
          </div>
          <div className="mt-2 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
            {formatBRL(totalFreightRevenue)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-500 tabular-nums">
            {activeFreights.length} fretes registrados
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Lucro Líquido dos Fretes</span>
            <DollarSign className="w-4 h-4 text-emerald-600" />
          </div>
          <div
            className={`mt-2 text-2xl font-mono font-bold tabular-nums ${
              totalFreightProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {formatBRL(totalFreightProfit)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-500 tabular-nums">
            Despesas por frete: {formatBRL(totalFreightExpenses)} ({freightExpenses.length} lançamentos)
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Resultado Líquido Geral</span>
            <FileText className="w-4 h-4 text-neutral-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-mono font-bold tabular-nums ${
              netCompanyResult >= 0 ? 'text-neutral-950' : 'text-red-600'
            }`}
          >
            {formatBRL(netCompanyResult)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-500 tabular-nums">
            Despesas gerais: {formatBRL(totalGeneralExpenses)}
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-500">
            <span>Contas a Receber</span>
            <Users className="w-4 h-4 text-neutral-400" />
          </div>
          <div className="mt-2 text-2xl font-mono font-bold text-neutral-950 tabular-nums">
            {formatBRL(openReceivables)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-500 tabular-nums">
            {clients.length} clientes · {activeVehicles}/{vehicles.length} veículos operacionais
          </div>
        </div>
      </div>

      {/* Freight Quotes KPIs */}
      {canAccessMovingBudgets && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-neutral-950">Indicadores de Orçamentos de Fretes</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orcamentos')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap shrink-0"
            >
              Abrir Orçamentos
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Total de orçamentos</div>
              <div className="mt-1 text-xl font-mono font-bold text-neutral-950 tabular-nums">
                {quotes.length}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos enviados</div>
              <div className="mt-1 text-xl font-mono font-bold text-amber-700 tabular-nums">
                {quotesSentCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos aprovados</div>
              <div className="mt-1 text-xl font-mono font-bold text-emerald-700 tabular-nums">
                {approvedAndConvertedQuotes.length}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos recusados</div>
              <div className="mt-1 text-xl font-mono font-bold text-red-600 tabular-nums">
                {quotesRejectedCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Faturamento aprovado</div>
              <div className="mt-1 text-base sm:text-lg font-mono font-bold text-neutral-950 tabular-nums truncate">
                {formatBRL(quotesApprovedRevenue)}
              </div>
              <div className="text-[10px] text-neutral-500 tabular-nums mt-0.5">
                Custo est.: {formatBRL(quotesApprovedCost)}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/60">
              <div className="text-[11px] font-medium text-emerald-800">Lucro previsto fretes</div>
              <div
                className={`mt-1 text-base sm:text-lg font-mono font-bold tabular-nums truncate ${
                  quotesApprovedProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {formatBRL(quotesApprovedProfit)}
              </div>
              <div className="text-[10px] text-emerald-700 tabular-nums mt-0.5">
                Margem: {quotesAverageMargin.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Moving Budgets KPIs */}
      {canAccessMovingBudgets && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-neutral-950">Indicadores de Orçamentos de Mudanças</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orcamentos-mudancas')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap shrink-0"
            >
              Abrir Orçamentos de Mudanças
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Total de orçamentos</div>
              <div className="mt-1 text-xl font-mono font-bold text-neutral-950 tabular-nums">
                {movingMetrics.totalCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos enviados</div>
              <div className="mt-1 text-xl font-mono font-bold text-amber-700 tabular-nums">
                {movingMetrics.sentCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos aprovados</div>
              <div className="mt-1 text-xl font-mono font-bold text-emerald-700 tabular-nums">
                {movingMetrics.approvedCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Orçamentos recusados</div>
              <div className="mt-1 text-xl font-mono font-bold text-red-600 tabular-nums">
                {movingMetrics.rejectedCount}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-neutral-200 bg-neutral-50/70">
              <div className="text-[11px] font-medium text-neutral-500">Faturamento aprovado</div>
              <div className="mt-1 text-base sm:text-lg font-mono font-bold text-neutral-950 tabular-nums truncate">
                {formatBRL(movingMetrics.approvedRevenue)}
              </div>
              <div className="text-[10px] text-neutral-500 tabular-nums mt-0.5">
                Despesas: {formatBRL(movingMetrics.approvedExpenses)}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/60">
              <div className="text-[11px] font-medium text-emerald-800">Lucro líquido mudanças</div>
              <div
                className={`mt-1 text-base sm:text-lg font-mono font-bold tabular-nums truncate ${
                  movingMetrics.approvedNetProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {formatBRL(movingMetrics.approvedNetProfit)}
              </div>
              <div className="text-[10px] text-emerald-700 tabular-nums mt-0.5">
                Margem: {movingMetrics.averageMarginPercent.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Chart + Receivables Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-sm font-bold text-neutral-950">Desempenho Financeiro Mensal</h2>
              <p className="text-xs text-neutral-500">
                Receitas brutas, despesas totais e lucro líquido acumulado
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('relatorios')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap shrink-0"
            >
              Ver relatórios
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {chartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-neutral-200 rounded-lg p-6">
              <p className="text-sm font-medium text-neutral-700">Sem movimentações registradas ainda</p>
              <p className="text-xs text-neutral-500 mt-1 mb-4">
                Cadastre seu primeiro frete ou despesa para visualizar os gráficos financeiros.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('fretes')}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                Registrar Primeiro Frete
              </button>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => formatBRL(Number(val) || 0)}
                    contentStyle={{
                      backgroundColor: '#0a0a0a',
                      border: '1px solid #262626',
                      borderRadius: '8px',
                      color: '#fff',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="receitas" name="Receitas" fill="#171717" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="despesas" name="Despesas" fill="#a3a3a3" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="lucro" name="Lucro Líquido" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Open Receivables List */}
        <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-bold text-neutral-950">Contas a Receber em Aberto</h2>
            <button
              type="button"
              onClick={() => onNavigate('financeiro')}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
            >
              Gerenciar
            </button>
          </div>

          {pendingReceivables.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-center py-8 text-xs text-neutral-500">
              Nenhuma conta a receber pendente no momento.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {pendingReceivables.map((rec) => (
                <div key={rec.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900 truncate">
                      {rec.clientName}
                    </div>
                    <div className="text-[11px] text-neutral-500 truncate">
                      {rec.description} · Venc. {formatDateBR(rec.dueDate)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono font-bold text-neutral-950 tabular-nums">
                      {formatBRL(rec.amount)}
                    </div>
                    <div className="text-[11px] text-amber-700 font-medium">
                      {PAYMENT_METHOD_LABELS[rec.paymentMethod]}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Freights Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-neutral-950">Fretes Recentes e Lucratividade</h2>
            <p className="text-xs text-neutral-500">
              Lucro calculado automaticamente a partir do valor do frete menos despesas individuais
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('fretes')}
            className="px-3.5 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Abrir Fretes
          </button>
        </div>

        {recentFreights.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Nenhum frete cadastrado ainda.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Cliente</th>
                  <th className="py-2.5 px-4">Rota</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Valor</th>
                  <th className="py-2.5 px-4 text-right">Despesas</th>
                  <th className="py-2.5 px-4 text-right">Lucro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {recentFreights.map((f) => (
                  <tr key={f.id} className="hover:bg-neutral-50/70">
                    <td className="py-2.5 px-4 font-mono font-semibold text-neutral-950 whitespace-nowrap">
                      {f.code}
                    </td>
                    <td className="py-2.5 px-4 text-neutral-800 max-w-[180px] truncate">
                      {f.clientName}
                    </td>
                    <td
                      className="py-2.5 px-4 text-neutral-600 whitespace-nowrap"
                      title={`${f.origin} → ${f.destination}`}
                    >
                      <div className="max-w-[220px] truncate text-[11px] font-medium">
                        {abbreviateAddress(f.origin, 22)} → {abbreviateAddress(f.destination, 22)}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-neutral-700 whitespace-nowrap">
                      {FREIGHT_STATUS_LABELS[f.status]}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-neutral-900">
                      {formatBRL(f.freightValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-neutral-600">
                      {formatBRL(f.totalExpenses)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                        f.netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {formatBRL(f.netProfit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
