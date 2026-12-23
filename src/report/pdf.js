// Minimal text-only PDF writer: A4, built-in Helvetica with WinAnsiEncoding. One byte per character throughout,
// so string lengths are byte offsets.
const WIN = { '€': 128, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151 };
const byte = ch => {
  const n = ch.codePointAt(0);
  if (WIN[ch]) return String.fromCharCode(WIN[ch]);
  if (n >= 32 && n < 127 || n >= 160 && n < 256) return ch;
  if (/\s/.test(ch)) return ' ';
  const base = ch.normalize('NFKD')[0]; return base.charCodeAt(0) < 127 && base !== ch ? base : '?';
};
export const winAnsi = s => Array.from(String(s ?? ''), byte).join('');
// Rough Helvetica widths in em, erring wide so lines never run off the page.
const em = ch => /[ijlI.,:;'!| ]/.test(ch) ? 0.29 : /[mwMW@%—…]/.test(ch) ? 0.95 : /[A-Z]/.test(ch) ? 0.73 : 0.58;
const width = (s, size) => Array.from(s).reduce((n, ch) => n + em(ch), 0) * size;

export function wrap(text, size, max) {
  const lines = []; let line = '';
  for (let word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    if (line && width(line + ' ' + word, size) <= max) { line += ' ' + word; continue; }
    if (line) lines.push(line);
    while (width(word, size) > max) { let n = word.length - 1; while (n > 1 && width(word.slice(0, n), size) > max) n--; lines.push(word.slice(0, n)); word = word.slice(n); }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

// blocks: [{ text, size?, bold?, gap? }]. Returns the file as a Uint8Array.
export function pdf(blocks) {
  const W = 595, H = 842, M = 50, pages = [[]];
  let y = H - M;
  for (const { text, size = 11, bold = false, gap = 0 } of blocks) {
    y -= gap;
    for (const line of wrap(winAnsi(text), size, W - 2 * M)) {
      if (y - size < M) { pages.push([]); y = H - M; }
      y -= size;
      pages.at(-1).push(`BT /F${bold ? 2 : 1} ${size} Tf ${M} ${y.toFixed(1)} Td (${line.replace(/[\\()]/g, '\\$&')}) Tj ET`);
      y -= size * 0.4;
    }
  }
  const font = name => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, font('Helvetica'), font('Helvetica-Bold')];
  pages.forEach((ops, i) => {
    const stream = ops.join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, ch => ch.charCodeAt(0));
}
