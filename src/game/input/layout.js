/**
 * Раскладка касаний: слева зона плавающего стика, справа дугой три кнопки под большой палец.
 * Стили лежат здесь же, чтобы раскладка работала без сборщика стилей.
 */
const STYLE_ID = 'darkgame-controls';

const CSS = `
.gc{position:absolute;inset:0;pointer-events:none;z-index:2;
  --gc-pad-b:calc(16px + env(safe-area-inset-bottom,0px));
  --gc-pad-r:calc(14px + env(safe-area-inset-right,0px));
  --gc-a:clamp(76px,22vmin,108px);--gc-b:clamp(60px,17vmin,84px)}
.gc-stick{position:absolute;left:0;bottom:0;width:48%;height:58%;pointer-events:auto}
.gc-base{position:absolute;left:calc(84px + env(safe-area-inset-left,0px));top:calc(100% - 92px - env(safe-area-inset-bottom,0px));
  width:112px;height:112px;margin:-56px 0 0 -56px;border-radius:50%;pointer-events:none;
  border:1px solid rgba(255,255,255,.28);background:radial-gradient(circle,rgba(255,255,255,.08),rgba(0,0,0,.28) 70%);opacity:.6}
.gc-stick[data-active] .gc-base{opacity:1}
.gc-knob{position:absolute;left:30px;top:30px;width:50px;height:50px;border-radius:50%;
  background:rgba(255,255,255,.82);box-shadow:0 0 18px rgba(255,255,255,.35)}
.gc-btn{position:absolute;display:flex;align-items:center;justify-content:center;pointer-events:auto;
  min-width:56px;min-height:56px;padding:0;margin:0;border-radius:50%;border:1px solid rgba(255,255,255,.4);
  background:rgba(8,8,10,.55);color:#fff;font:700 13px/1 inherit;font-family:inherit;text-transform:uppercase;
  letter-spacing:.04em;cursor:pointer}
.gc-btn[data-pressed]{background:rgba(255,255,255,.3);transform:scale(.93)}
.gc-attack{width:var(--gc-a);height:var(--gc-a);right:var(--gc-pad-r);bottom:var(--gc-pad-b);font-size:15px}
.gc-block{width:var(--gc-b);height:var(--gc-b);right:calc(var(--gc-pad-r) + var(--gc-a) + 14px);bottom:var(--gc-pad-b)}
.gc-special{width:var(--gc-b);height:var(--gc-b);right:var(--gc-pad-r);bottom:calc(var(--gc-pad-b) + var(--gc-a) + 14px);opacity:.45}
.gc-special[data-ready]{opacity:1;border-color:#fff;box-shadow:0 0 22px rgba(255,255,255,.6),inset 0 0 14px rgba(255,255,255,.35)}
`;

const LABELS = { attack: 'Удар', block: 'Блок', special: 'Спец' };

export default function mountControls(root, labels = {}) {
  const doc = root.ownerDocument;
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
  }
  const make = (tag, className, parent) => {
    const el = doc.createElement(tag);
    el.className = className;
    parent.appendChild(el);
    return el;
  };
  const wrap = make('div', 'gc', root);
  const stick = make('div', 'gc-stick', wrap);
  const base = make('div', 'gc-base', stick);
  const knob = make('div', 'gc-knob', base);
  const elements = { stick, base, knob };
  Object.keys(LABELS).forEach((name) => {
    const button = make('button', `gc-btn gc-${name}`, wrap);
    button.type = 'button';
    button.tabIndex = -1;
    button.textContent = labels[name] || LABELS[name];
    elements[name] = button;
  });
  return { elements, remove: () => wrap.remove() };
}
