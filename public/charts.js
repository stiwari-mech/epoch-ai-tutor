// Two small SVG charts with hover tooltips. No chart library.

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function tooltipFor(container) {
  let tip = container.querySelector('.chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    container.appendChild(tip);
  }
  return tip;
}

function wireTooltips(container) {
  const tip = tooltipFor(container);
  const show = (target) => {
    tip.innerHTML = `<strong>${esc(target.dataset.title)}</strong><span>${esc(target.dataset.detail)}</span>`;
    tip.hidden = false;
    const box = container.getBoundingClientRect();
    const mark = target.getBoundingClientRect();
    const left = Math.min(
      Math.max(mark.left - box.left + mark.width / 2 - tip.offsetWidth / 2, 0),
      box.width - tip.offsetWidth
    );
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(mark.top - box.top - tip.offsetHeight - 8, 0)}px`;
  };
  container.querySelectorAll('[data-title]').forEach((el) => {
    el.addEventListener('pointerenter', () => show(el));
    el.addEventListener('focus', () => show(el));
    el.addEventListener('pointerleave', () => (tip.hidden = true));
    el.addEventListener('blur', () => (tip.hidden = true));
  });
}

/**
 * Horizontal bars, one per row, on a 0-100% scale.
 * rows: [{ label, value (0-100 or null when there is no data), detail }]
 */
export function barChart(container, rows) {
  container.innerHTML = `
    <div class="bars" role="group" aria-label="Accuracy by topic">
      ${rows
        .map((r) =>
          r.value === null
            ? `<div class="bar-row">
                 <span class="bar-label">${esc(r.label)}</span>
                 <span class="bar-track"><span class="bar-none">Not started</span></span>
                 <span class="bar-value"></span>
               </div>`
            : `<div class="bar-row" tabindex="0" role="img" aria-label="${esc(r.label)}: ${esc(r.detail)}" data-title="${esc(r.label)}" data-detail="${esc(r.detail)}">
                 <span class="bar-label">${esc(r.label)}</span>
                 <span class="bar-track"><span class="bar-fill" style="width:${Math.max(r.value, 1)}%"></span></span>
                 <span class="bar-value">${Math.round(r.value)}%</span>
               </div>`
        )
        .join('')}
      <div class="bar-row bar-axis" aria-hidden="true">
        <span></span>
        <span class="bar-ticks"><i>0%</i><i>50%</i><i>100%</i></span>
        <span></span>
      </div>
    </div>`;
  wireTooltips(container);
}

/**
 * A single line with a dot per point, on a 0-100% scale.
 * points: [{ label, value (0-100), detail }]
 */
export function lineChart(container, points) {
  const width = 520;
  const height = 210;
  const pad = { left: 38, right: 14, top: 12, bottom: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (i) => pad.left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v) => pad.top + plotH - (v / 100) * plotH;

  const grid = [0, 25, 50, 75, 100]
    .map(
      (v) =>
        `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(v)}" y2="${y(v)}" class="grid"/>` +
        `<text x="${pad.left - 8}" y="${y(v) + 4}" class="tick" text-anchor="end">${v}%</text>`
    )
    .join('');

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p.value)}`).join(' ');
  const area =
    points.length > 1
      ? `<path d="${path} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z" class="area"/>`
      : '';

  const step = Math.ceil(points.length / 6);
  const dots = points
    .map((p, i) => {
      const showTick = i % step === 0 || i === points.length - 1;
      return (
        `<circle cx="${x(i)}" cy="${y(p.value)}" r="5" class="dot"/>` +
        (showTick ? `<text x="${x(i)}" y="${height - 8}" class="tick" text-anchor="middle">${esc(p.label)}</text>` : '') +
        `<rect x="${x(i) - 16}" y="${pad.top}" width="32" height="${plotH}" class="hit" tabindex="0" role="img" aria-label="${esc(p.label)}: ${esc(p.detail)}" data-title="${esc(p.label)}" data-detail="${esc(p.detail)}"/>`
      );
    })
    .join('');

  const last = points[points.length - 1];
  const endLabel = `<text x="${Math.min(x(points.length - 1), width - pad.right - 4)}" y="${Math.max(y(last.value) - 12, 12)}" class="value" text-anchor="end">${Math.round(last.value)}%</text>`;

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="group" aria-label="Accuracy in each round">
      ${grid}${area}
      ${points.length > 1 ? `<path d="${path}" class="line"/>` : ''}
      ${dots}${endLabel}
    </svg>`;
  wireTooltips(container);
}
