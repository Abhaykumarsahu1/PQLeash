import { logoSvg } from "./logo";

export function mountLanding(onEnter: () => void) {
  if (document.getElementById("landing")) return;

  const particles = Array.from({ length: 26 }, () => {
    const x = Math.random() * 100, s = 2 + Math.random() * 3, d = 9 + Math.random() * 10, w = -Math.random() * 14;
    return `<i class="pt" style="--x:${x.toFixed(1)}%;--s:${s.toFixed(1)}px;--d:${d.toFixed(1)}s;--w:${w.toFixed(1)}s"></i>`;
  }).join("");
  const title = "PQLEASH".split("").map((c, i) => `<span style="--i:${i}">${c}</span>`).join("");

  const el = document.createElement("div");
  el.id = "landing";
  el.className = "landing";
  el.innerHTML = `
    <div class="l-grid"></div>
    ${particles}
    <div class="l-center">
      <div class="logo-wrap">
        <i class="ring r1"></i><i class="ring r2"></i>
        ${logoSvg("hero")}
      </div>
      <div class="logo-shadow"></div>
      <p class="l-kicker fade" style="--dl:1.0s">WELCOME TO</p>
      <h1 class="l-title">${title}</h1>
      <p class="l-sub fade" style="--dl:1.9s">A quantum-safe leash for AI agents that move money.</p>
      <button class="l-enter fade" style="--dl:2.3s" id="lEnter"><span>Enter the console</span><b>→</b></button>
    </div>`;
  document.body.appendChild(el);
  document.body.style.overflow = "hidden";

  const btn = el.querySelector<HTMLButtonElement>("#lEnter")!;
  btn.focus({ preventScroll: true });
  btn.onclick = () => {
    if (el.classList.contains("leaving")) return;
    el.classList.add("leaving");
    window.setTimeout(() => {
      el.remove();
      document.body.style.overflow = "";
      onEnter();
    }, 800);
  };
}