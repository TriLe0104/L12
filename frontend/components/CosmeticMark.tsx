"use client";

const INK = "#1a1a1a";

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 100 100" className="cosmetic-svg" aria-hidden="true">
      {children}
    </svg>
  );
}

function brim(fill = "#1a1a1a", rx = 30) {
  return <ellipse cx="50" cy="86" rx={rx} ry="8" fill={fill} stroke={INK} strokeWidth="3" />;
}

/** Drawn cosmetics. The head pieces put their opening on y=86 so it meets the crown. */
export function CosmeticMark({ id }: { id: string }) {
  const node = MARKS[id];
  if (!node) {
    return (
      <Frame>
        <circle cx="50" cy="58" r="18" fill="#d7d3ea" stroke={INK} strokeWidth="3" />
      </Frame>
    );
  }
  return <Frame>{node}</Frame>;
}

const MARKS: Record<string, React.ReactNode> = {
  ballcap: (
    <>
      <path d="M18 70c6-28 58-28 64 0" fill="#2563eb" stroke={INK} strokeWidth="3" />
      <path d="M16 68h28c2 8-4 12-16 10-8-1-12-4-12-10z" fill="#1d4ed8" stroke={INK} strokeWidth="3" />
      <path d="M46 46c8-6 16-6 22 0" fill="none" stroke="#93c5fd" strokeWidth="3" />
    </>
  ),
  beret: (
    <>
      <ellipse cx="54" cy="62" rx="30" ry="16" fill="#9f1239" stroke={INK} strokeWidth="3" transform="rotate(-18 54 62)" />
      <circle cx="70" cy="50" r="6" fill="#be123c" stroke={INK} strokeWidth="3" />
      {brim("#7f1d1d", 22)}
    </>
  ),
  bucket: (
    <>
      <path d="M28 50h44v22H28z" fill="#d6c4a3" stroke={INK} strokeWidth="3" />
      <path d="M16 72h68l-8 12H24z" fill="#c4b092" stroke={INK} strokeWidth="3" />
      <path d="M32 56h12" stroke="#efe4cf" strokeWidth="3" />
    </>
  ),
  propeller: (
    <>
      <path d="M26 48c4-20 44-20 48 0v24H26z" fill="#16a34a" stroke={INK} strokeWidth="3" />
      <rect x="24" y="68" width="52" height="12" rx="4" fill="#bbf7d0" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="40" r="4" fill="#facc15" stroke={INK} strokeWidth="2" />
      <path d="M22 36h22M56 28h22" stroke="#facc15" strokeWidth="5" strokeLinecap="round" />
    </>
  ),
  bandana: (
    <>
      <path d="M18 70c20-28 44-28 64 0l-8 14H26z" fill="#e11d48" stroke={INK} strokeWidth="3" />
      <path d="M40 78l10 12 10-12" fill="#fb7185" stroke={INK} strokeWidth="3" />
      <circle cx="34" cy="64" r="3" fill="#fff" />
      <circle cx="66" cy="64" r="3" fill="#fff" />
    </>
  ),
  cowboy: (
    <>
      <path d="M34 40c4-16 28-16 32 0v28H34z" fill="#a16207" stroke={INK} strokeWidth="3" />
      <path d="M10 70c16 10 64 10 80 0 0 8-16 14-40 14S10 78 10 70z" fill="#854d0e" stroke={INK} strokeWidth="3" />
      <path d="M36 52h28" stroke="#fde68a" strokeWidth="3" />
    </>
  ),
  bowler: (
    <>
      <path d="M28 46c0-18 44-18 44 0v22H28z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M22 40h16" stroke="#6b7280" strokeWidth="3" />
      {brim("#111827", 32)}
    </>
  ),
  newsboy: (
    <>
      <path d="M22 62c4-26 52-30 60-4l-4 16H26z" fill="#92400e" stroke={INK} strokeWidth="3" />
      <path d="M20 70h36c0 8-8 12-20 10-8-1-16-4-16-10z" fill="#78350f" stroke={INK} strokeWidth="3" />
      <path d="M30 52h28M34 60h20" stroke="#d6b48a" strokeWidth="2" />
    </>
  ),
  witch: (
    <>
      <path d="M50 12l28 58H22z" fill="#6d28d9" stroke={INK} strokeWidth="3" />
      <rect x="30" y="62" width="40" height="8" fill="#111827" stroke={INK} strokeWidth="3" />
      <rect x="44" y="60" width="10" height="12" fill="#fbbf24" stroke={INK} strokeWidth="2" />
      {brim("#4c1d95", 34)}
    </>
  ),
  "paper-crown": (
    <>
      <path d="M16 78l8-32 10 16 16-28 16 28 10-16 8 32z" fill="#facc15" stroke={INK} strokeWidth="3" />
      <circle cx="34" cy="62" r="3" fill="#ef4444" />
      <circle cx="50" cy="54" r="3" fill="#3b82f6" />
      <circle cx="66" cy="62" r="3" fill="#ef4444" />
    </>
  ),
  wizard: (
    <>
      <path d="M50 8l26 62H24z" fill="#1d4ed8" stroke={INK} strokeWidth="3" />
      <path d="M42 28l3 6 6 1-5 4 2 6-6-3-6 3 2-6-5-4 6-1z" fill="#fef08a" />
      <path d="M58 46l2 4 4 1-3 3 1 4-4-2-4 2 1-4-3-3 4-1z" fill="#fef08a" />
      {brim("#1e3a8a", 34)}
    </>
  ),
  tricorne: (
    <>
      <path d="M18 70c8-8 16-6 22 0 6-10 16-12 24-4 8-8 18-6 22 4 2 10-10 16-34 16S16 80 18 70z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M40 62h20" stroke="#fbbf24" strokeWidth="3" />
    </>
  ),
  "gold-crown": (
    <>
      <path d="M16 80l6-34 12 16 16-28 16 28 12-16 6 34z" fill="#f5c542" stroke={INK} strokeWidth="3" />
      <circle cx="28" cy="58" r="4" fill="#ef4444" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="46" r="4" fill="#3b82f6" stroke={INK} strokeWidth="2" />
      <circle cx="72" cy="58" r="4" fill="#22c55e" stroke={INK} strokeWidth="2" />
    </>
  ),
  halo: (
    <>
      <ellipse cx="50" cy="42" rx="26" ry="10" fill="none" stroke="#f6d36b" strokeWidth="7" />
      <ellipse cx="50" cy="42" rx="26" ry="10" fill="none" stroke="#fff6cc" strokeWidth="2" />
    </>
  ),
  dragon: (
    <>
      <path d="M22 78V48l10-8 8 10 10-20 10 20 8-10 10 8v30z" fill="#166534" stroke={INK} strokeWidth="3" />
      <path d="M18 40c8-16 8-8 14 2M82 40c-8-16-8-8-14 2" fill="none" stroke="#166534" strokeWidth="6" strokeLinecap="round" />
      <path d="M36 62h28" stroke="#bbf7d0" strokeWidth="3" />
    </>
  ),
  phoenix: (
    <>
      <path d="M50 70c-20-4-28-24-18-40 8 10 14 10 18-6 4 16 10 16 18 6 10 16 2 36-18 40z" fill="#f97316" stroke={INK} strokeWidth="3" />
      <path d="M50 70c-8-16 0-28 0-40 0 12 8 24 0 40z" fill="#fde68a" />
      <path d="M30 78c8 8 32 8 40 0" fill="none" stroke="#ea580c" strokeWidth="4" />
    </>
  ),
  voidhood: (
    <>
      <path d="M24 86c2-40 10-58 26-58s24 18 26 58z" fill="#312e81" stroke={INK} strokeWidth="3" />
      <path d="M36 58c6 16 22 16 28 0v28H36z" fill="#1e1b4b" />
      <circle cx="42" cy="62" r="3" fill="#c4b5fd" />
      <circle cx="58" cy="62" r="3" fill="#c4b5fd" />
    </>
  ),
  nova: (
    <>
      <path d="M50 14l6 16 16 2-12 10 4 16-14-8-14 8 4-16-12-10 16-2z" fill="#fff7d6" stroke="#f5c542" strokeWidth="3" />
      <path d="M18 82l8-16 8 8 8-14 8 14 8-8 8 16z" fill="#f5c542" stroke={INK} strokeWidth="3" />
    </>
  ),
  laurel: (
    <>
      <path d="M30 80c-8-16-6-36 8-48M70 80c8-16 6-36-8-48" fill="none" stroke="#166534" strokeWidth="4" />
      <path d="M28 68c8-2 10-8 8-12M36 56c8 0 12-6 10-12M44 46c8 2 12-4 8-10M72 68c-8-2-10-8-8-12M64 56c-8 0-12-6-10-12M56 46c-8 2-12-4-8-10" fill="#22c55e" stroke="#14532d" strokeWidth="2" />
    </>
  ),
  monastar: (
    <>
      <ellipse cx="50" cy="78" rx="24" ry="7" fill="none" stroke="#f5c542" strokeWidth="4" />
      <path d="M50 28l7 16 16 2-12 10 4 16-15-9-15 9 4-16-12-10 16-2z" fill="#f5c542" stroke={INK} strokeWidth="3" />
    </>
  ),
  rounds: (
    <>
      <circle cx="32" cy="50" r="16" fill="none" stroke={INK} strokeWidth="4" />
      <circle cx="68" cy="50" r="16" fill="none" stroke={INK} strokeWidth="4" />
      <path d="M48 50h4M16 48H8M84 48h8" stroke={INK} strokeWidth="3" />
    </>
  ),
  brows: (
    <>
      <rect x="12" y="38" width="32" height="26" rx="4" fill="none" stroke={INK} strokeWidth="6" />
      <rect x="56" y="38" width="32" height="26" rx="4" fill="none" stroke={INK} strokeWidth="6" />
      <path d="M44 50h12" stroke={INK} strokeWidth="4" />
    </>
  ),
  shades: (
    <>
      <path d="M10 42h80v8H10z" fill="#111827" />
      <rect x="12" y="44" width="32" height="22" rx="4" fill="#111827" stroke={INK} strokeWidth="3" />
      <rect x="56" y="44" width="32" height="22" rx="4" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M28 50h8" stroke="#64748b" strokeWidth="2" />
    </>
  ),
  monocle: (
    <>
      <circle cx="36" cy="50" r="16" fill="none" stroke="#d6d3d1" strokeWidth="4" />
      <path d="M36 66c0 14 6 18 6 24" fill="none" stroke="#d6d3d1" strokeWidth="2" />
      <path d="M28 46h6" stroke="#fff" strokeWidth="2" />
    </>
  ),
  hearts: (
    <>
      <path d="M32 44c-8-10-18 2-8 12l8 8 8-8c10-10 0-22-8-12z" fill="#fb7185" stroke={INK} strokeWidth="3" />
      <path d="M68 44c-8-10-18 2-8 12l8 8 8-8c10-10 0-22-8-12z" fill="#fb7185" stroke={INK} strokeWidth="3" />
      <path d="M46 50h8" stroke={INK} strokeWidth="3" />
    </>
  ),
  starshades: (
    <>
      <path d="M32 36l4 10 10 1-8 6 3 10-9-6-9 6 3-10-8-6 10-1z" fill="#f5c542" stroke={INK} strokeWidth="2" />
      <path d="M70 36l4 10 10 1-8 6 3 10-9-6-9 6 3-10-8-6 10-1z" fill="#f5c542" stroke={INK} strokeWidth="2" />
      <path d="M46 50h10" stroke={INK} strokeWidth="3" />
    </>
  ),
  visor: (
    <>
      <path d="M8 46h84v16c-20 10-64 10-84 0z" fill="#22d3ee" stroke={INK} strokeWidth="3" />
      <path d="M16 50h28" stroke="#ecfeff" strokeWidth="3" />
      <path d="M8 46h84" stroke="#0891b2" strokeWidth="3" />
    </>
  ),
  goldmono: (
    <>
      <circle cx="36" cy="50" r="16" fill="none" stroke="#f5c542" strokeWidth="5" />
      <circle cx="36" cy="50" r="10" fill="none" stroke="#fff6cc" strokeWidth="2" />
      <path d="M36 66c2 12 8 16 10 24" fill="none" stroke="#f5c542" strokeWidth="2" />
    </>
  ),
  eclipse: (
    <>
      <path d="M6 44h88v18H6z" fill="#111827" stroke="#f5c542" strokeWidth="3" />
      <path d="M18 52h64" stroke="#fef08a" strokeWidth="3" />
      <circle cx="50" cy="53" r="4" fill="#f5c542" />
    </>
  ),
  collar: (
    <>
      <path d="M18 46h64c-4 16-16 22-32 22S22 62 18 46z" fill="#e11d48" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="58" r="7" fill="#f5c542" stroke={INK} strokeWidth="2" />
    </>
  ),
  bellcollar: (
    <>
      <path d="M20 42h60c-4 12-14 16-30 16S24 54 20 42z" fill="#e11d48" stroke={INK} strokeWidth="3" />
      <path d="M42 58h16l-2 16h-12z" fill="#f5c542" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="78" r="3" fill="#fef3c7" />
    </>
  ),
  bowtie: (
    <>
      <path d="M50 50l-28-14 6 14-6 14zM50 50l28-14-6 14 6 14z" fill="#e11d48" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="50" r="6" fill="#f5c542" stroke={INK} strokeWidth="2" />
    </>
  ),
  scarf: (
    <>
      <path d="M22 40h56v16H22z" fill="#ef4444" stroke={INK} strokeWidth="3" />
      <path d="M36 56h16v30H36z" fill="#ef4444" stroke={INK} strokeWidth="3" />
      <path d="M22 46h56M36 64h16M36 74h16" stroke="#fff" strokeWidth="3" />
    </>
  ),
  pearls: (
    <>
      <circle cx="22" cy="48" r="5" fill="#f8fafc" stroke={INK} strokeWidth="2" />
      <circle cx="36" cy="56" r="5" fill="#f8fafc" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="60" r="5" fill="#f8fafc" stroke={INK} strokeWidth="2" />
      <circle cx="64" cy="56" r="5" fill="#f8fafc" stroke={INK} strokeWidth="2" />
      <circle cx="78" cy="48" r="5" fill="#f8fafc" stroke={INK} strokeWidth="2" />
    </>
  ),
  blacktie: (
    <>
      <path d="M50 50l-26-12 5 12-5 12zM50 50l26-12-5 12 5 12z" fill="#111827" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="50" r="5" fill="#e5e7eb" stroke={INK} strokeWidth="2" />
    </>
  ),
  medal: (
    <>
      <path d="M38 28h8l8 24h-24zM54 28h8l-8 24h-8z" fill="#ef4444" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="66" r="16" fill="#f5c542" stroke={INK} strokeWidth="3" />
      <path d="M50 56l2 6 6 1-4 4 1 6-5-3-5 3 1-6-4-4 6-1z" fill="#fff7d6" />
    </>
  ),
  chain: (
    <>
      <ellipse cx="30" cy="46" rx="8" ry="6" fill="none" stroke="#f5c542" strokeWidth="4" />
      <ellipse cx="44" cy="54" rx="8" ry="6" fill="none" stroke="#f5c542" strokeWidth="4" />
      <ellipse cx="58" cy="54" rx="8" ry="6" fill="none" stroke="#f5c542" strokeWidth="4" />
      <ellipse cx="72" cy="46" rx="8" ry="6" fill="none" stroke="#f5c542" strokeWidth="4" />
    </>
  ),
  cape: (
    <>
      <path d="M16 40c8 8 60 8 68 0l6 40c-16 12-64 12-80 0z" fill="#b91c1c" stroke={INK} strokeWidth="3" />
      <path d="M28 48c8 20 36 20 44 0" fill="#7f1d1d" />
    </>
  ),
  royal: (
    <>
      <path d="M14 42c10 6 62 6 72 0l8 42c-18 12-70 12-88 0z" fill="#6d28d9" stroke={INK} strokeWidth="3" />
      <path d="M18 44c10 10 54 10 64 0" fill="#f8fafc" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="62" r="5" fill="#f5c542" stroke={INK} strokeWidth="2" />
    </>
  ),
  fez: (
    <>
      <path d="M32 78l6-34h24l6 34z" fill="#b91c1c" stroke={INK} strokeWidth="3" />
      <path d="M48 44c6-16 0-16 2 0" fill="none" stroke="#f5c542" strokeWidth="3" />
      <circle cx="50" cy="28" r="4" fill="#f5c542" stroke={INK} strokeWidth="2" />
      {brim("#7f1d1d", 24)}
    </>
  ),
  headband: (
    <>
      <path d="M16 62h68v14H16z" fill="#f472b6" stroke={INK} strokeWidth="3" />
      <path d="M62 62c8-14 22-8 18 8-6 4-14 2-18-8z" fill="#ec4899" stroke={INK} strokeWidth="3" />
      <circle cx="74" cy="64" r="4" fill="#fbcfe8" stroke={INK} strokeWidth="2" />
    </>
  ),
  sunhat: (
    <>
      <path d="M34 58c2-20 30-20 32 0" fill="#f5d9a8" stroke={INK} strokeWidth="3" />
      <path d="M40 50h16" stroke="#fff7e6" strokeWidth="3" />
      <ellipse cx="50" cy="78" rx="40" ry="12" fill="#e7c48a" stroke={INK} strokeWidth="3" />
    </>
  ),
  jester: (
    <>
      <path d="M18 80c8-34 2-18 14-46 6 20 6 8 10 46z" fill="#7c3aed" stroke={INK} strokeWidth="3" />
      <path d="M38 80c4-38 4-14 12-50 6 26 4 12 10 50z" fill="#f59e0b" stroke={INK} strokeWidth="3" />
      <path d="M58 80c6-28 6-12 14-44 8 22 4 14 10 44z" fill="#16a34a" stroke={INK} strokeWidth="3" />
      <circle cx="30" cy="38" r="5" fill="#f5c542" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="28" r="5" fill="#f5c542" stroke={INK} strokeWidth="2" />
      <circle cx="74" cy="38" r="5" fill="#f5c542" stroke={INK} strokeWidth="2" />
    </>
  ),
  chef: (
    <>
      <path d="M28 70c-8-20 4-36 16-28 2-16 22-18 26-2 12-4 20 14 10 30z" fill="#f8fafc" stroke={INK} strokeWidth="3" />
      <rect x="30" y="68" width="40" height="14" rx="3" fill="#e2e8f0" stroke={INK} strokeWidth="3" />
    </>
  ),
  deerstalker: (
    <>
      <path d="M24 58c4-22 48-24 54-2v16H24z" fill="#92400e" stroke={INK} strokeWidth="3" />
      <path d="M16 68c0 18 10 22 16 14V68z" fill="#78350f" stroke={INK} strokeWidth="3" />
      <path d="M84 68c0 18-10 22-16 14V68z" fill="#78350f" stroke={INK} strokeWidth="3" />
      <path d="M42 46c6-8 12-8 16 2" fill="none" stroke="#f5c542" strokeWidth="3" />
    </>
  ),
  fedora: (
    <>
      <path d="M30 52c2-16 16-22 20-8 4-14 18-8 20 8v16H30z" fill="#44403c" stroke={INK} strokeWidth="3" />
      <path d="M36 54h28" stroke="#a8a29e" strokeWidth="3" />
      {brim("#292524", 36)}
    </>
  ),
  viking: (
    <>
      <path d="M30 80V50c0-16 40-16 40 0v30z" fill="#94a3b8" stroke={INK} strokeWidth="3" />
      <path d="M30 54c-16-6-18 12-6 16M70 54c16-6 18 12 6 16" fill="#e2e8f0" stroke={INK} strokeWidth="3" />
      <path d="M38 64h24" stroke="#cbd5e1" strokeWidth="4" />
    </>
  ),
  ushanka: (
    <>
      <path d="M26 64c2-24 46-26 50 0v12H26z" fill="#7f1d1d" stroke={INK} strokeWidth="3" />
      <path d="M16 72c2 18 12 20 18 12V72z" fill="#9f1239" stroke={INK} strokeWidth="3" />
      <path d="M84 72c-2 18-12 20-18 12V72z" fill="#9f1239" stroke={INK} strokeWidth="3" />
      <path d="M34 56h32" stroke="#fecdd3" strokeWidth="3" />
    </>
  ),
  mortarboard: (
    <>
      <path d="M50 40l38 12-38 12L12 52z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M34 56h32v16H34z" fill="#1f2937" stroke={INK} strokeWidth="3" />
      <path d="M80 50c8 12 4 24-4 30" fill="none" stroke="#f5c542" strokeWidth="3" />
      <circle cx="74" cy="82" r="3" fill="#f5c542" />
    </>
  ),
  catears: (
    <>
      <path d="M22 80l8-36 16 28z" fill="#1a1a1a" stroke={INK} strokeWidth="3" />
      <path d="M28 74l5-18 8 14z" fill="#fb7185" />
      <path d="M62 80l8-36 16 28z" fill="#1a1a1a" stroke={INK} strokeWidth="3" />
      <path d="M68 74l5-18 8 14z" fill="#fb7185" />
      <path d="M16 80h68" stroke={INK} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  antlers: (
    <>
      <path d="M34 84c-2-22 6-30-8-42M24 52c10-2 12 8 18 4M40 64c8 0 8 8 14 4" fill="none" stroke="#d6b48a" strokeWidth="5" strokeLinecap="round" />
      <path d="M66 84c2-22-6-30 8-42M76 52c-10-2-12 8-18 4M60 64c-8 0-8 8-14 4" fill="none" stroke="#d6b48a" strokeWidth="5" strokeLinecap="round" />
    </>
  ),
  comet: (
    <>
      <path d="M50 16l5 12 12 2-9 8 3 12-11-7-11 7 3-12-9-8 12-2z" fill="#fff7d6" stroke="#f5c542" strokeWidth="3" />
      <path d="M20 80c20-18 40-18 60 0" fill="none" stroke="#f5c542" strokeWidth="5" />
      <path d="M30 72c14-8 26-8 40 0" fill="none" stroke="#fff" strokeWidth="2" />
    </>
  ),
  eyepatch: (
    <>
      <path d="M8 46h84" stroke={INK} strokeWidth="3" />
      <ellipse cx="32" cy="54" rx="16" ry="14" fill="#111827" stroke={INK} strokeWidth="3" />
    </>
  ),
  blush: (
    <>
      <ellipse cx="28" cy="64" rx="12" ry="7" fill="#fb7185" />
      <ellipse cx="72" cy="64" rx="12" ry="7" fill="#fb7185" />
    </>
  ),
  goggles: (
    <>
      <circle cx="32" cy="50" r="16" fill="#67e8f9" stroke={INK} strokeWidth="4" />
      <circle cx="70" cy="50" r="16" fill="#67e8f9" stroke={INK} strokeWidth="4" />
      <path d="M48 50h6M8 46h8M84 46h8" stroke={INK} strokeWidth="4" />
      <path d="M24 44h8" stroke="#ecfeff" strokeWidth="2" />
    </>
  ),
  blooms: (
    <>
      <circle cx="32" cy="46" r="6" fill="#f472b6" />
      <circle cx="24" cy="54" r="6" fill="#fb7185" />
      <circle cx="40" cy="54" r="6" fill="#fb7185" />
      <circle cx="28" cy="62" r="6" fill="#f9a8d4" />
      <circle cx="36" cy="62" r="6" fill="#f9a8d4" />
      <circle cx="32" cy="54" r="4" fill="#fde68a" stroke={INK} strokeWidth="2" />
      <circle cx="68" cy="46" r="6" fill="#f472b6" />
      <circle cx="60" cy="54" r="6" fill="#fb7185" />
      <circle cx="76" cy="54" r="6" fill="#fb7185" />
      <circle cx="64" cy="62" r="6" fill="#f9a8d4" />
      <circle cx="72" cy="62" r="6" fill="#f9a8d4" />
      <circle cx="68" cy="54" r="4" fill="#fde68a" stroke={INK} strokeWidth="2" />
    </>
  ),
  domino: (
    <>
      <path d="M8 48h16M76 48h16" stroke={INK} strokeWidth="3" />
      <path d="M18 40h22c6 8 6 18 0 26H18c-8-8-8-18 0-26z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M60 40h22c6 8 6 18 0 26H60c-8-8-8-18 0-26z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M40 50h20" stroke={INK} strokeWidth="4" />
    </>
  ),
  lorgnette: (
    <>
      <circle cx="32" cy="48" r="14" fill="none" stroke="#f5c542" strokeWidth="4" />
      <circle cx="66" cy="48" r="14" fill="none" stroke="#f5c542" strokeWidth="4" />
      <path d="M46 48h6" stroke="#f5c542" strokeWidth="3" />
      <path d="M78 56c8 12 6 22 0 30" fill="none" stroke="#f5c542" strokeWidth="3" />
      <circle cx="28" cy="44" r="3" fill="#fff6cc" />
    </>
  ),
  starburn: (
    <>
      <path d="M32 30l4 10 10 1-8 6 3 10-9-6-9 6 3-10-8-6 10-1z" fill="#fff7d6" stroke="#f5c542" strokeWidth="2" />
      <path d="M70 30l4 10 10 1-8 6 3 10-9-6-9 6 3-10-8-6 10-1z" fill="#fff7d6" stroke="#f5c542" strokeWidth="2" />
      <path d="M46 50h10" stroke="#f5c542" strokeWidth="3" />
    </>
  ),
  ribbon: (
    <>
      <path d="M18 46h64v12H18z" fill="#f472b6" stroke={INK} strokeWidth="3" />
      <path d="M50 52l-16 8 4 12zM50 52l16 8-4 12z" fill="#ec4899" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="52" r="4" fill="#fbcfe8" stroke={INK} strokeWidth="2" />
    </>
  ),
  lei: (
    <>
      <circle cx="16" cy="42" r="6" fill="#f472b6" stroke={INK} strokeWidth="2" />
      <circle cx="32" cy="52" r="6" fill="#facc15" stroke={INK} strokeWidth="2" />
      <circle cx="48" cy="58" r="6" fill="#fb7185" stroke={INK} strokeWidth="2" />
      <circle cx="64" cy="56" r="6" fill="#a3e635" stroke={INK} strokeWidth="2" />
      <circle cx="78" cy="48" r="6" fill="#f472b6" stroke={INK} strokeWidth="2" />
      <circle cx="90" cy="40" r="5" fill="#facc15" stroke={INK} strokeWidth="2" />
    </>
  ),
  spikes: (
    <>
      <path d="M16 58h68v14H16z" fill="#111827" stroke={INK} strokeWidth="3" />
      <path d="M22 58l6-16 6 16M38 58l6-16 6 16M54 58l6-16 6 16M70 58l6-16 6 16" fill="#e5e7eb" stroke={INK} strokeWidth="2" />
    </>
  ),
  amulet: (
    <>
      <path d="M22 36c8 18 48 18 56 0" fill="none" stroke="#f5c542" strokeWidth="4" />
      <path d="M42 56h16l-8 12z" fill="#f5c542" stroke={INK} strokeWidth="2" />
      <circle cx="50" cy="78" r="10" fill="#22d3ee" stroke={INK} strokeWidth="3" />
      <path d="M46 74h6" stroke="#ecfeff" strokeWidth="2" />
    </>
  ),
  signet: (
    <>
      <path d="M14 48h72v16H14z" fill="#f5c542" stroke={INK} strokeWidth="3" />
      <circle cx="50" cy="56" r="8" fill="#7c3aed" stroke={INK} strokeWidth="2" />
      <path d="M22 52h12M66 52h12" stroke="#fff6cc" strokeWidth="2" />
    </>
  ),
};
