export function logoSvg(uid: string, still = false): string {
  return `<svg class="logo${still ? " still" : ""}" viewBox="0 0 120 120" role="img" aria-label="PQLeash logo">
    <defs>
      <linearGradient id="g1-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6dc9c"/><stop offset="1" stop-color="#b9862a"/></linearGradient>
      <linearGradient id="g2-${uid}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#8b7bff"/><stop offset="1" stop-color="#cfc8ff"/></linearGradient>
    </defs>
    <path class="dr" pathLength="1" stroke="url(#g1-${uid})" stroke-width="3.2" d="M60 6 L106.8 33 V87 L60 114 L13.2 87 V33 Z"/>
    <circle class="dr d2" pathLength="1" stroke="url(#g2-${uid})" stroke-width="3.2" cx="48" cy="60" r="19"/>
    <path class="dr d3" pathLength="1" stroke="url(#g1-${uid})" stroke-width="3.2" d="M67 56 C 78 46, 94 52, 89 63"/>
    <circle class="dot" cx="89" cy="67" r="4.6" fill="url(#g1-${uid})"/>
  </svg>`;
}