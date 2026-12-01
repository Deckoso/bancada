// Produção (v1.0, E8): a tela para olhar de manhã — andamento por projeto, o que está travado, quanto se produziu e o uso das IAs.
// Os números vêm prontos do processo principal (production:snapshot, só leitura, cache de 5 min). Aqui só se desenha.
// Gráficos em SVG próprio (sem biblioteca), com as cores dos tokens Aurora: claro e escuro mudam sozinhos.
// Todo texto dos dados entra por textContent (h() e createTextNode): nunca innerHTML.
// Memória: um único painel montado por vez; trocar de tela ou atualizar descarta o desenho anterior; sem temporizador.
'use strict';
(function () {
  const { h, clear, toast } = window.UI;
  const B = window.bancada;
  const REMOTE = !!window.__REMOTE;
  const NS = 'http://www.w3.org/2000/svg';
  let opts = {};
  let seq = 0;
  let range = 'day';          // 'day' | 'week'
  let last = null;            // último snapshot (para trocar Dia/Semana sem pedir de novo)
  let host = null;

  function init(o) { opts = o || {}; }

  const svg = (tag, attrs, ...kids) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, String(v));
    for (const k of kids.flat()) if (k != null && k !== false) el.appendChild(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
    return el;
  };

  const hhmm = (ts) => { try { return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  const dayWord = (n) => (n == null ? 'sem registro' : n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`);
  const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  const fmtH = (n) => (n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10).replace('.', ','));
  const money = (n) => `US$ ${n.toFixed(2).replace('.', ',')}`;
  const resetText = (w) => {
    if (!w || !w.resets_at) return '';
    const ms = w.resets_at * 1000 - Date.now(); if (ms <= 0) return '';
    const m = Math.round(ms / 60000);
    if (m < 60) return `renova em ${m} min`;
    if (m < 24 * 60) return `renova às ${hhmm(w.resets_at * 1000)}`;
    return `renova em ${Math.round(m / 1440)} dias`;
  };

  // ---------- gráfico de barras em SVG ----------
  // values/labels: mesma quantidade. A última barra (hoje / esta semana) é a que brilha; as outras ficam em tom suave.
  function barChart({ values, labels, titles, fmt = (n) => String(n), strong = [] }) {
    const W = 320, H = 132, padT = 16, padB = 22, padX = 4;
    const n = values.length; const slot = (W - padX * 2) / n; const bw = Math.min(26, slot * 0.62);
    const max = Math.max(...values, 1); const plotH = H - padT - padB;
    const g = svg('g');
    g.appendChild(svg('line', { x1: padX, x2: W - padX, y1: H - padB + 0.5, y2: H - padB + 0.5, class: 'pc-axis' }));
    values.forEach((v, i) => {
      const x = padX + slot * i + (slot - bw) / 2; const bh = v > 0 ? Math.max(3, (plotH * v) / max) : 0;
      const isLast = i === n - 1;
      const bar = svg('g', { class: isLast ? 'pc-bar last' : 'pc-bar' },
        svg('title', {}, `${titles[i]}: ${fmt(v)}`),
        svg('rect', { x: x.toFixed(1), y: (H - padB - bh).toFixed(1), width: bw.toFixed(1), height: (v > 0 ? bh : 1.5).toFixed(1), rx: 3, class: v > 0 ? 'pc-rect' : 'pc-rect zero' }),
        v > 0 ? svg('text', { x: (x + bw / 2).toFixed(1), y: (H - padB - bh - 4).toFixed(1), class: 'pc-val', 'text-anchor': 'middle' }, fmt(v)) : null,
        svg('text', { x: (x + bw / 2).toFixed(1), y: H - 7, class: strong.includes(i) ? 'pc-lab strong' : 'pc-lab', 'text-anchor': 'middle' }, labels[i]));
      g.appendChild(bar);
    });
    return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'pc-svg', role: 'img', preserveAspectRatio: 'xMidYMid meet' }, g);
  }

  function chartCard(title, sub, series, key, fmt, unit) {
    const rows = range === 'day' ? series.days : series.weeks;
    const labels = rows.map(r => (range === 'day' ? WD[new Date(r.at).getDay()] : `${r.start.slice(8)}/${r.start.slice(5, 7)}`));
    const titles = rows.map(r => (range === 'day' ? `${r.day.slice(8)}/${r.day.slice(5, 7)}` : `semana de ${r.start.slice(8)}/${r.start.slice(5, 7)}`));
    const values = rows.map(r => r[key]);
    const total = values.reduce((a, b) => a + b, 0);
    return h('div', { class: 'pc-card aurora-glass' },
      h('div', { class: 'pc-card-head' }, h('b', { text: title }), h('span', { class: 'muted small', text: sub })),
      h('div', { class: 'pc-big' }, h('span', { text: fmt(total) }), h('span', { class: 'muted small', text: ` ${unit} em ${range === 'day' ? '14 dias' : '8 semanas'}` })),
      barChart({ values, labels, titles, fmt, strong: [values.length - 1] }));
  }

  // ---------- blocos ----------
  function meter(label, w, extra) {
    if (!w) return h('div', { class: 'pc-meter-row' }, h('span', { class: 'pc-meter-label', text: label }), h('span', { class: 'muted small', text: 'sem leitura' }));
    const tone = w.pct >= 95 ? 'err' : w.pct >= 80 ? 'warn' : '';
    return h('div', { class: 'pc-meter-row' },
      h('span', { class: 'pc-meter-label', text: label }),
      h('div', { class: 'pc-meter', role: 'img', 'aria-label': `${label}: usou ${w.pct}%, sobra ${w.left}%` }, h('div', { class: `pc-meter-fill ${tone}`, style: { width: `${Math.max(2, w.pct)}%` } })),
      h('span', { class: 'pc-meter-num', text: `sobra ${w.left}%` }),
      h('span', { class: 'muted small pc-meter-reset', text: [`usou ${w.pct}%`, resetText(w), extra].filter(Boolean).join(' · ') }));
  }

  function projectRow(p) {
    const bar = p.pct == null
      ? h('div', { class: 'pc-prog none' }, h('span', { class: 'muted small', text: 'sem plano registrado' }))
      : h('div', { class: 'pc-prog' }, h('div', { class: 'pc-prog-bar' }, h('div', { class: 'pc-prog-fill', style: { width: `${Math.max(p.pct ? 2 : 0, p.pct)}%` } })), h('span', { class: 'pc-prog-pct', text: `${p.pct}%` }));
    return h('div', { class: `pc-proj ${p.status === 'shelf' ? 'shelf' : ''}` },
      h('div', { class: 'pc-proj-head' },
        h('button', { class: 'pc-proj-name', 'data-help': 'producao-projeto', onclick: () => opts.goProject && opts.goProject(p.id) }, p.name),
        p.phase ? h('span', { class: 'chip', text: p.phase }) : null,
        p.status === 'shelf' ? h('span', { class: 'chip', text: 'estante' }) : null,
        h('span', { class: 'grow' }),
        h('span', { class: 'muted small', text: p.source && p.pct != null ? `por ${p.source}` : '' })),
      bar,
      h('div', { class: 'pc-proj-meta small' },
        p.last ? h('div', {}, h('span', { class: 'muted', text: 'Último trabalho: ' }), p.last) : null,
        p.next ? h('div', {}, h('span', { class: 'muted', text: 'Próximo passo: ' }), p.next) : null,
        h('div', { class: 'muted' }, `Último sinal ${dayWord(p.idleDays)} · ${p.commits7} commits em 7 dias${p.hours7 ? ` · ${fmtH(p.hours7)} h de agente` : ''}`)));
  }

  function stuckBlock(s) {
    const nothing = !s.total;
    const sect = (title, items, line) => items.length ? h('div', { class: 'pc-stuck-sect' },
      h('div', { class: 'pc-stuck-title' }, h('b', { text: title }), h('span', { class: 'chip', text: String(items.length) })),
      items.slice(0, 8).map(line), items.length > 8 ? h('div', { class: 'muted small', text: `e mais ${items.length - 8}` }) : null) : null;
    const goBtn = (id, name) => h('button', { class: 'pc-link', 'data-help': 'producao-projeto', onclick: () => opts.goProject && opts.goProject(id) }, name || 'Inbox');
    return h('div', { class: 'pc-stuck' },
      nothing ? h('p', { class: 'muted', text: 'Nada travado. Nenhum projeto parado, nada esperando por você.' }) : null,
      sect(`Sem atividade há ${s.days}+ dias`, s.idle, (i) => h('div', { class: 'pc-stuck-row' }, goBtn(i.id, i.name), h('span', { class: 'muted small', text: dayWord(i.days) }))),
      sect('Esperando sua decisão', s.pending, (i) => h('div', { class: 'pc-stuck-row' }, h('span', { class: 'chip', text: i.kind }), h('span', { class: 'pc-stuck-text', text: i.text }), goBtn(i.project, i.name))),
      sect('Aprovações abertas', s.approvals, (i) => h('div', { class: 'pc-stuck-row' }, h('span', { class: 'chip', text: i.kind }), h('span', { class: 'pc-stuck-text', text: i.text }), i.project ? goBtn(i.project, i.name) : null)),
      sect('Lembretes vencidos', s.reminders, (i) => h('div', { class: 'pc-stuck-row' }, h('span', { class: 'pc-stuck-text', text: i.text }), goBtn(i.project, i.name), h('span', { class: 'muted small', text: new Date(i.due).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) }))));
  }

  function aiBlock(ai) {
    const acc = ai.claude.accounts;
    const claude = h('div', { class: 'pc-card aurora-glass' },
      h('div', { class: 'pc-card-head' }, h('b', { text: 'Claude' }), h('span', { class: 'muted small', text: acc.length > 1 ? `${acc.length} contas` : 'limite da conta' })),
      acc.length ? acc.slice(0, 3).map((a, i) => h('div', { class: 'pc-acc' }, acc.length > 1 ? h('div', { class: 'muted small', text: `Conta ${i + 1}` }) : null, meter('5 horas', a.five), meter('Semana', a.week)))
        : h('p', { class: 'muted small', text: 'Sem leitura ainda. Abra um Claude por um terminal da Bancada e o limite aparece aqui.' }));
    const cx = ai.codex;
    const codex = h('div', { class: 'pc-card aurora-glass' },
      h('div', { class: 'pc-card-head' }, h('b', { text: 'Codex' }), h('span', { class: 'muted small', text: cx.plan ? `plano ${cx.plan}` : 'limite do plano' })),
      cx.five || cx.week ? [meter('5 horas', cx.five), meter('Semana', cx.week), cx.reached ? h('p', { class: 'small amber-text', text: 'O limite do Codex foi atingido.' }) : null]
        : h('p', { class: 'muted small', text: 'Sem leitura. O Codex só é medido enquanto há um terminal Codex aberto.' }));
    const per = ai.perProject;
    const proj = h('div', { class: 'pc-card aurora-glass pc-wide' },
      h('div', { class: 'pc-card-head' }, h('b', { text: 'Por projeto (7 dias)' }), h('span', { class: 'muted small', text: 'o limite é da conta; aqui entra o que dá para atribuir' })),
      per.length ? h('div', { class: 'pc-table' },
        h('div', { class: 'pc-tr head small muted' }, h('span', { text: 'Projeto' }), h('span', { class: 'num', text: 'Agente' }), ai.cost ? h('span', { class: 'num', text: 'Custo' }) : null),
        per.map(r => h('div', { class: 'pc-tr' }, h('span', { text: r.name }), h('span', { class: 'num', text: `${fmtH(r.hours7)} h` }), ai.cost ? h('span', { class: 'num', text: r.cost != null ? money(r.cost) : '-' }) : null)))
        : h('p', { class: 'muted small', text: 'Ainda sem horas medidas: a Bancada soma o tempo em que o agente trabalha enquanto ela está aberta.' }),
      ai.cost ? h('p', { class: 'muted small', text: `Custo estimado: ${money(ai.cost.total)} (${ai.cost.note}).` }) : h('p', { class: 'muted small', text: 'Custo não é mostrado: a barra de status do Claude não trouxe esse dado.' }));
    return h('div', { class: 'pc-grid' }, claude, codex, proj);
  }

  function section(title, hint, ...kids) {
    return h('section', { class: 'pc-sect' }, h('div', { class: 'pc-sect-head' }, h('h3', { text: title }), hint ? h('span', { class: 'muted small', text: hint }) : null), kids);
  }

  function draw(snap) {
    last = snap;
    const root = clear(host);
    const wrap = h('div', { class: 'prod' });
    const seg = (k, txt) => h('button', { class: `pc-seg ${range === k ? 'on' : ''}`, 'data-help': 'producao-escala', onclick: () => { range = k; if (last) draw(last); } }, txt);
    wrap.appendChild(h('div', { class: 'pc-top' },
      h('div', { class: 'pc-top-text' }, h('div', { class: 'muted small', text: `Atualizado às ${hhmm(snap.at)}. Tudo calculado aqui no computador, sem internet.` })),
      h('span', { class: 'grow' }),
      REMOTE ? null : h('label', { class: 'pc-days small muted', 'data-help': 'producao-dias' }, 'Parado há ',
        (() => {
          const sel = h('select', { class: 'pc-select', 'aria-label': 'Dias sem atividade para considerar travado' },
            [1, 2, 3, 5, 7, 14, 30].map(n => h('option', { value: String(n), selected: n === snap.stuckDays ? true : null }, `${n} ${n === 1 ? 'dia' : 'dias'}`)));
          sel.addEventListener('change', async () => { try { await B.production.setStuckDays(Number(sel.value)); await refresh(true); } catch (e) { toast(e.message); } });
          return sel;
        })()),
      h('button', { class: 'aurora-btn aurora-btn--glass sm', 'data-help': 'producao-atualizar', onclick: () => refresh(true) }, 'Atualizar')));
    wrap.appendChild(section('Andamento por projeto', 'fase e % vêm do plano do projeto (.planning) ou das pendências',
      snap.projects.length ? h('div', { class: 'pc-projs' }, snap.projects.map(projectRow)) : h('p', { class: 'muted', text: 'Nenhum projeto ainda.' })));
    wrap.appendChild(section('Travado', snap.stuck.total ? `${snap.stuck.total} ${snap.stuck.total === 1 ? 'coisa' : 'coisas'} esperando` : '', stuckBlock(snap.stuck)));
    const p = snap.produced;
    wrap.appendChild(section('Quanto produziu', `esta semana: ${p.totals.commits7} commits · ${p.totals.tasks7} pendências fechadas · ${fmtH(p.totals.hours7)} h de agente (últimos 7 dias)`,
      h('div', { class: 'pc-seg-row' }, seg('day', 'Dia'), seg('week', 'Semana')),
      h('div', { class: 'pc-grid' },
        chartCard('Commits', 'versões guardadas no git', p, 'commits', (n) => String(n), 'commits'),
        chartCard('Pendências fechadas', 'marcadas como feitas', p, 'tasks', (n) => String(n), 'fechadas'),
        chartCard('Horas de agente', p.hoursSince ? `medido desde ${p.hoursSince.slice(8)}/${p.hoursSince.slice(5, 7)}` : 'começa a contar agora', p, 'hours', fmtH, 'h'))));
    wrap.appendChild(section('Uso das IAs', 'quanto sobra do limite', aiBlock(snap.ai)));
    root.appendChild(wrap);
  }

  async function refresh(force) {
    if (!host) return;
    const my = ++seq;
    try {
      const snap = await B.production.snapshot(force ? { force: true } : {});
      if (my !== seq) return;
      draw(snap);
    } catch (e) {
      if (my !== seq) return;
      clear(host).appendChild(h('div', { class: 'prod' }, h('p', { class: 'muted', text: `Não consegui montar a Produção: ${String(e && e.message || e).replace(/^\[[A-Z_]+\]\s*/, '')}` })));
    }
  }

  function mount(el) {
    host = el; clear(host);
    host.appendChild(h('div', { class: 'prod' }, h('p', { class: 'muted', text: 'Calculando…' })));
    return refresh(false);
  }
  function unmount() { seq++; last = null; if (host) clear(host); host = null; }

  window.ProductionUI = { init, mount, unmount };
})();
