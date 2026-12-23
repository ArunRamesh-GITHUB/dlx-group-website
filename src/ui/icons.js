// Original line icons for the trade tiles.
import { h, raw } from '../html.js';
const P = {
  builders: '<path d="M6 40h36M10 40V20l14-10 14 10v20M19 40V28h10v12"/>',
  roofers: '<path d="M5 26 24 10l19 16M12 24v16h24V24M31 16V9h6v12"/>',
  electricians: '<path d="M27 5 12 27h10l-2 16 16-24H26Z"/>',
  plumbers: '<path d="M8 18h18a8 8 0 0 1 8 8v4M8 12v12M28 30h12M34 37c2 3 3 4 3 5a3 3 0 0 1-6 0c0-1 1-2 3-5Z"/>',
  groundworks: '<path d="M6 34h24v8H6zM12 34V22h10l4 12M22 24l12-12 8 10-7 3-4-5M9 42h0"/>',
  'windows-doors': '<path d="M8 8h32v32H8zM24 8v32M8 24h32"/>',
  suppliers: '<path d="M6 12h16v10H6zM26 12h16v10H26zM16 26h16v10H16zM6 40h36"/>',
  contractors: '<path d="M10 30a14 14 0 0 1 28 0M6 31h36v6H6zM20 17v-6h8v6"/>'
};
export const icon = k => h`<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${raw(P[k] || P.contractors)}</svg>`;
