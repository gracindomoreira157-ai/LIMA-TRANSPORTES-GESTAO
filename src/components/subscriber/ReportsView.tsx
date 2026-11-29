import React, { useState } from 'react';
import { Download } from 'lucide-react';
import {
  PAYMENT_METHOD_LABELS,
  formatBRL,
  formatDateBR,
  type Freight,
  type GeneralExpense,
  type PaymentMethod,
  type Revenue,
} from '../../types/domain';

interface ReportsViewProps {
  freights: Freight[];
  revenues: Revenue[];
  generalExpenses: GeneralExpense[];
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  freights,
  revenues,
  generalExpenses,
}) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const inRange = (d: string) => {
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  };

  const filteredFreights = freights.filter((f) => f.status !== 'cancelled' && inRange(f.departureDate));
  const filteredExtraRevenues = revenues.filter((r) => !r.freightId && inRange(r.date));
  const filteredGeneralExpenses = generalExpenses.filter((g) => inRange(g.date));

  const freightGross = filteredFreights.reduce((acc, f) => acc + f.freightValue, 0);
  const freightExp = filteredFreights.reduce((acc, f) => acc + f.totalExpenses, 0);
  const freightProfit = freightGross - freightExp;
  const extraRev = filteredExtraRevenues.reduce((acc, r) => acc + r.amount, 0);
  const genExp = filteredGeneralExpenses.reduce((acc, g) => acc + g.amount, 0);
  const consolidatedNetProfit = freightProfit + extraRev - genExp;
  const marginPct = freightGross > 0 ? (freightProfit / freightGross) * 100 : 0;

  const paymentMethods: PaymentMethod[] = ['pix', 'dinheiro', 'cartao', 'transferencia'];
  const byPaymentMethod = paymentMethods.map((method) => {
    const total = filteredFreights
      .filter((f) => f.paymentMethod === method)
      .reduce((acc, f) => acc + f.freightValue, 0);
    return { method, total };
  });

  const exportCsv = () => {
    const rows = [
      ['Codigo', 'Data', 'Cliente', 'Rota', 'Pagamento', 'Valor Bruto', 'Despesas Frete', 'Lucro Liquido'],
      ...filteredFreights.map((f) => [
        f.code,
        f.departureDate,
        f.clientName,
        `${f.origin} -> ${f.destination}`,
        PAYMENT_METHOD_LABELS[f.paymentMethod],
        f.freightValue.toFixed(2),
        f.totalExpenses.toFixed(2),
        f.netProfit.toFixed(2),
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio_lucro_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Period Filters */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-medium text-neutral-600 mb-1">Data Inicial</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-neutral-600 mb-1">Data Final</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
            />
          </div>
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
              }}
              className="px-3 py-2 text-xs font-medium text-neutral-600 hover:text-neutral-950"
            >
              Limpar filtro
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-neutral-950 hover:bg-neutral-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Exportar CSV
        </button>
      </div>

      {/* Profit Breakdown KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Faturamento Bruto (Fretes)</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-neutral-950">
            {formatBRL(freightGross)}
          </div>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Lucro Operacional dos Fretes</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-emerald-700">
            {formatBRL(freightProfit)}
          </div>
          <div className="text-[11px] font-mono text-neutral-500 tabular-nums mt-0.5">
            Margem média: {marginPct.toFixed(1)}%
          </div>
        </div>
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <div className="text-xs text-neutral-500">Despesas Gerais da Empresa</div>
          <div className="mt-1 text-xl font-mono font-bold tabular-nums text-neutral-950">
            {formatBRL(genExp)}
          </div>
        </div>
        <div className="bg-neutral-950 text-white rounded-xl p-4">
          <div className="text-xs text-neutral-400">Lucro Líquido Consolidado</div>
          <div
            className={`mt-1 text-xl font-mono font-bold tabular-nums ${
              consolidatedNetProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {formatBRL(consolidatedNetProfit)}
          </div>
          <div className="text-[11px] text-neutral-400 mt-0.5">
            Fretes + Receitas extras − Despesas totais
          </div>
        </div>
      </div>

      {/* Payment Method Breakdown */}
      <div className="bg-white border border-neutral-200 rounded-xl p-5">
        <h3 className="text-sm font-bold text-neutral-950 mb-4">Distribuição por Forma de Pagamento</h3>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {byPaymentMethod.map((item) => (
            <div key={item.method} className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200">
              <div className="text-xs text-neutral-500">{PAYMENT_METHOD_LABELS[item.method]}</div>
              <div className="mt-1 text-base font-mono font-bold tabular-nums text-neutral-950">
                {formatBRL(item.total)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Detailed Freight Profit Table */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200">
          <h3 className="text-sm font-bold text-neutral-950">Demonstrativo de Lucro por Frete</h3>
        </div>
        {filteredFreights.length === 0 ? (
          <div className="p-8 text-center text-xs text-neutral-500">
            Nenhum frete encontrado no período selecionado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold text-neutral-500">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Data</th>
                  <th className="py-2.5 px-4">Cliente</th>
                  <th className="py-2.5 px-4">Rota</th>
                  <th className="py-2.5 px-4 text-right">Valor Frete</th>
                  <th className="py-2.5 px-4 text-right">Despesas</th>
                  <th className="py-2.5 px-4 text-right">Lucro Líquido</th>
                  <th className="py-2.5 px-4 text-right">Margem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-xs">
                {filteredFreights.map((f) => {
                  const pct = f.freightValue > 0 ? (f.netProfit / f.freightValue) * 100 : 0;
                  return (
                    <tr key={f.id}>
                      <td className="py-2.5 px-4 font-mono font-semibold text-neutral-950">{f.code}</td>
                      <td className="py-2.5 px-4 font-mono text-neutral-600">{formatDateBR(f.departureDate)}</td>
                      <td className="py-2.5 px-4 text-neutral-800">{f.clientName}</td>
                      <td className="py-2.5 px-4 text-neutral-600 whitespace-nowrap">
                        {f.origin} → {f.destination}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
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
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-neutral-700">
                        {pct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
