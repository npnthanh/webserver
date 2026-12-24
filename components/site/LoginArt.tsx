/**
 * Hình mặc định của trang đăng nhập (khi chưa tải ảnh riêng ở Cấu hình website): đường dây cao thế lúc bình minh, núi
 * nhiều lớp trong sương. Vẽ bằng công thức (cột thép giàn, dây võng, sườn núi) nên nét ở mọi cỡ, không có chữ hay số.
 * Khung hình neo theo cạnh dưới: khẩu hiệu luôn nằm trên sườn đồi tối.
 */
type Point = [number, number];
const n = (value: number) => Number(value.toFixed(1));
const poly = (points: Point[]) => points.map(([x, y], i) => `${i ? "L" : "M"}${n(x)} ${n(y)}`).join("");

/** Số giả ngẫu nhiên cố định theo chỉ số (server và trình duyệt vẽ giống hệt nhau). */
const hash = (i: number) => {
  const value = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return value - Math.floor(value);
};
/** Nhiễu mượt 1 chiều. */
const noise = (x: number) => {
  const i = Math.floor(x);
  const f = x - i;
  const t = f * f * (3 - 2 * f);
  return hash(i) * (1 - t) + hash(i + 1) * t;
};

/** Sườn núi: nhiều lớp nhiễu chồng nhau, lớp càng nhỏ càng gồ ghề. */
function ridge(base: number, height: number, scale: number, seed: number, slope = 0) {
  const points: Point[] = [];
  for (let x = 0; x <= 800; x += 8) {
    const u = x / scale + seed;
    const y = noise(u) * 0.62 + noise(u * 2.3 + 9) * 0.25 + noise(u * 5.1 + 3) * 0.1 + noise(u * 13) * 0.035;
    points.push([x, base - y * height + (slope * x) / 800]);
  }
  return `${poly(points)}L800 870L0 870Z`;
}

/** Hàng cây trên sườn đồi gần: ngọn cao thấp không đều. */
function treeline(base: number, slope: number) {
  const points: Point[] = [[0, 870]];
  let x = 0;
  for (let i = 0; x <= 806; i += 1) {
    const ground = base + (slope * x) / 800 - noise(x / 170 + 4) * 26;
    const tall = 5 + hash(i + 300) * 15 * (0.35 + noise(x / 60 + 20));
    const half = 1.6 + hash(i + 700) * 2.2;
    points.push([x, ground], [x + half, ground - tall], [x + half * 2, ground - tall * 0.12]);
    x += half * 2;
  }
  points.push([800, 870]);
  return `${poly(points)}Z`;
}

const ARMS = [
  { y: -196, length: 64 },
  { y: -228, length: 52 },
  { y: -258, length: 40 },
];
const INSULATOR = 13;
/** Nửa bề rộng thân cột theo độ cao. */
const bodyHalf = (y: number) => (y > -180 ? 40 + ((40 - 10) * y) / 180 : 10 + ((10 - 5) * (y + 180)) / 105);

/** Cột thép giàn 3 tầng xà, cao 300 (chân ở gốc toạ độ). */
const PYLON = (() => {
  const main: string[] = [];
  const brace: string[] = [];
  const strings: string[] = [];
  const levels = [0, -46, -84, -115, -141, -163, -180, -196, -212, -228, -243, -258, -272, -285];
  for (const side of [-1, 1]) main.push(poly([[40 * side, 0], [10 * side, -180], [5 * side, -285], [0, -300]]));
  levels.slice(0, -1).forEach((low, i) => {
    const high = levels[i + 1];
    const a = bodyHalf(low);
    const b = bodyHalf(high);
    brace.push(poly([[-a, low], [b, high]]), poly([[a, low], [-b, high]]), poly([[-b, high], [b, high]]));
    // Thanh phụ ở các khoang lớn phía chân cột.
    if (i < 3) {
      const mid = (low + high) / 2;
      brace.push(poly([[-bodyHalf(mid), mid], [-a * 0.42, low + (high - low) * 0.29]]), poly([[bodyHalf(mid), mid], [a * 0.42, low + (high - low) * 0.29]]));
    }
  });
  for (const arm of ARMS) {
    for (const side of [-1, 1]) {
      const root = bodyHalf(arm.y);
      const top = bodyHalf(arm.y - 14);
      const tip: Point = [arm.length * side, arm.y];
      main.push(poly([[root * side, arm.y], tip, [top * side, arm.y - 14]]));
      const at = (t: number, upper: boolean): Point =>
        upper ? [(top + (arm.length - top) * t) * side, arm.y - 14 * (1 - t)] : [(root + (arm.length - root) * t) * side, arm.y];
      brace.push(poly([at(0, true), at(0.25, false), at(0.25, true), at(0.5, false), at(0.5, true), at(0.75, false), at(0.75, true)]));
      strings.push(`M${tip[0]} ${tip[1]}v${INSULATOR}`);
    }
  }
  return { main: main.join(""), brace: brace.join(""), strings: strings.join("") };
})();

type Tower = { x: number; y: number; scale: number; color: string };
/** Từ xa tới gần; cột cuối nằm ngoài khung để dây chạy tiếp ra mép phải. */
const TOWERS: Tower[] = [
  { x: 176, y: 541, scale: 0.13, color: "#5d938a" },
  { x: 206, y: 548, scale: 0.21, color: "#4f877c" },
  { x: 254, y: 560, scale: 0.35, color: "#3a7164" },
  { x: 346, y: 584, scale: 0.66, color: "#1f5a4c" },
  { x: 580, y: 650, scale: 1.46, color: "#0a3f31" },
  { x: 1240, y: 850, scale: 3.4, color: "#0a3f31" },
];
/** Điểm treo dây: 6 dây pha dưới chuỗi sứ + dây chống sét trên đỉnh. */
const hooks = ({ x, y, scale }: Tower): Point[] => [
  ...ARMS.flatMap((arm) => [-1, 1].map((side): Point => [x + arm.length * side * scale, y + (arm.y + INSULATOR) * scale])),
  [x, y - 300 * scale],
];
const WIRES = TOWERS.slice(0, -1).map((from, i) => {
  const to = TOWERS[i + 1];
  const ends = hooks(to);
  const d = hooks(from)
    .map(([x1, y1], k) => {
      const [x2, y2] = ends[k];
      // Dây gần mắt võng nhiều hơn: điểm kéo lệch về phía cột gần.
      const sag = (k === 6 ? 16 : 30) * (from.scale + to.scale);
      return `M${n(x1)} ${n(y1)}Q${n(x1 + (x2 - x1) * 0.42)} ${n(y1 + (y2 - y1) * 0.42 + sag)} ${n(x2)} ${n(y2)}`;
    })
    .join("");
  return { d, color: to.color, width: Math.max(0.45, Math.min(1.5, from.scale * 1.1)) };
});

const RIDGES = [
  { d: ridge(520, 120, 260, 2.2), fill: "la-r1" },
  { d: ridge(545, 105, 210, 7.4, -14), fill: "la-r2" },
  { d: ridge(572, 82, 240, 12.6, 6), fill: "la-r3" },
];
const NEAR = ridge(618, 62, 330, 21.3, 24);
const TREES = treeline(650, 14);
const TURBINES = [
  { x: 58, y: 462, scale: 0.62 },
  { x: 112, y: 466, scale: 0.54 },
  { x: 160, y: 474, scale: 0.44 },
];

export function LoginArt({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden className={`overflow-hidden bg-[#06352a] ${className}`}>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 96 800 770" preserveAspectRatio="xMidYMax slice" fill="none">
        <defs>
          <linearGradient id="la-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3f8b9c" />
            <stop offset="0.38" stopColor="#86bfbd" />
            <stop offset="0.7" stopColor="#d5e2c9" />
            <stop offset="0.9" stopColor="#fbe7bf" />
            <stop offset="1" stopColor="#fde3b0" />
          </linearGradient>
          <radialGradient id="la-sun">
            <stop offset="0" stopColor="#fffaf0" />
            <stop offset="0.09" stopColor="#fff3d3" stopOpacity="0.95" />
            <stop offset="0.35" stopColor="#ffe2a6" stopOpacity="0.5" />
            <stop offset="1" stopColor="#ffdf9e" stopOpacity="0" />
          </radialGradient>
          {[
            ["la-r1", "#9cc4bb", "#e9ecd3", 0.62],
            ["la-r2", "#6ca499", "#c9ddca", 0.66],
            ["la-r3", "#3b7d70", "#97c0ae", 0.72],
            ["la-near", "#145846", "#3b7d68", 0.8],
          ].map(([id, top, mist, end]) => (
            // Mỗi lớp núi nhạt dần xuống chân: sương đọng giữa các lớp.
            <linearGradient key={id} id={String(id)} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={410} y2={410 + 330 * Number(end)}>
              <stop offset="0" stopColor={String(top)} />
              <stop offset="0.35" stopColor={String(top)} />
              <stop offset="1" stopColor={String(mist)} />
            </linearGradient>
          ))}
          <linearGradient id="la-front" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="610" y2="850">
            <stop offset="0" stopColor="#0a4333" />
            <stop offset="1" stopColor="#042a20" />
          </linearGradient>
          <filter id="la-blur" x="-20%" y="-200%" width="140%" height="500%">
            <feGaussianBlur stdDeviation="16 7" />
          </filter>
        </defs>

        <rect y="0" width="800" height="600" fill="url(#la-sky)" />
        <circle cx="236" cy="462" r="380" fill="url(#la-sun)" />
        {/* Mây mỏng */}
        <g filter="url(#la-blur)" fill="#fff6e2">
          <ellipse cx="180" cy="300" rx="190" ry="7" opacity="0.5" />
          <ellipse cx="420" cy="262" rx="150" ry="5" opacity="0.34" />
          <ellipse cx="640" cy="342" rx="210" ry="8" opacity="0.42" />
          <ellipse cx="350" cy="372" rx="230" ry="6" opacity="0.55" />
          <ellipse cx="90" cy="196" rx="130" ry="5" opacity="0.22" />
        </g>

        <path d={RIDGES[0].d} fill="url(#la-r1)" />
        {TURBINES.map(({ x, y, scale }, i) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${scale})`} fill="#f4f7ee">
            <path d="M-2.2 60 -1.2 -118H1.2L2.2 60Z" />
            <g transform="translate(0 -119)">
              <g className="la-spin" style={{ animationDuration: `${19 + i * 4}s` }}>
                {[20, 140, 260].map((angle) => (
                  <path key={angle} d="M-1.8 0C-2.6 -10 -2.2 -22 -0.3 -62C1.6 -30 2.2 -12 1.8 0Z" transform={`rotate(${angle})`} />
                ))}
              </g>
              <circle r="2.8" />
            </g>
          </g>
        ))}
        <path d={RIDGES[1].d} fill="url(#la-r2)" />
        <path d={RIDGES[2].d} fill="url(#la-r3)" />
        <ellipse cx="300" cy="568" rx="360" ry="13" fill="#f7edcf" opacity="0.5" filter="url(#la-blur)" />
        <path d={NEAR} fill="url(#la-near)" />

        {WIRES.map((wire) => (
          <path key={wire.d.slice(0, 16)} d={wire.d} stroke={wire.color} strokeWidth={wire.width} strokeOpacity="0.9" />
        ))}
        {TOWERS.slice(0, -1).map(({ x, y, scale, color }) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${scale})`} stroke={color} strokeLinejoin="round">
            <path d={PYLON.main} strokeWidth={Math.max(2, 0.75 / scale)} />
            {scale > 0.3 ? <path d={PYLON.brace} strokeWidth={Math.max(0.85, 0.42 / scale)} /> : null}
            {scale > 0.3 ? <path d={PYLON.strings} strokeWidth="3.4" strokeDasharray="1.6 1" /> : null}
          </g>
        ))}

        <path d={TREES} fill="url(#la-front)" />
      </svg>
      {/* Hạt phim rất nhẹ để các dải màu không bị phẳng. Tách lớp riêng để cánh quạt quay không phải vẽ lại. */}
      <svg className="absolute inset-0 h-full w-full opacity-[0.16] mix-blend-soft-light">
        <filter id="la-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#la-grain)" />
      </svg>
    </div>
  );
}
