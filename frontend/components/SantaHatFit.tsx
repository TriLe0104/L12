"use client";

import { MonaCloset } from "@/components/MonaCloset";
import { MonaLook } from "@/components/MonaLook";
import { isPngHat } from "@/lib/cosmetics";
import { equipWear, useLootWardrobe } from "@/lib/loot-client";
import { clearHatCustoms, hatIsDefault, useMonaHat } from "@/lib/santa-hat";
import { useUiTheme } from "@/lib/ui-theme";
import { resetWearTheme, useWearTheme } from "@/lib/wear-place";

const CAT = "/p5/cat-hover.jpg?v=2";

export function SantaHatFit() {
  const { theme } = useUiTheme();
  const loot = useLootWardrobe();
  const hat = useMonaHat(theme);
  const placed = useWearTheme(theme);
  const worn = loot.equipped[theme];
  const themeHead = theme === "christmas" ? "santa" : null;
  const placedDefault =
    (worn?.head ?? null) === themeHead &&
    !worn?.face &&
    !worn?.neck &&
    Object.keys(placed).length === 0 &&
    (!worn?.head || !isPngHat(worn.head) || hatIsDefault(theme, hat));

  async function onReset() {
    clearHatCustoms(theme);
    resetWearTheme(theme);
    const head = themeHead && (loot.items[themeHead] ?? 0) > 0 ? themeHead : null;
    await equipWear(theme, "head", head);
    await equipWear(theme, "face", null);
    await equipWear(theme, "neck", null);
  }

  return (
    <section className="ui-set-card" aria-label="Mona's closet">
      <h2>Mona&apos;s closet</h2>
      <p>Drag any piece to move it. The corner resizes, the top knob turns it. Each theme keeps its own outfit.</p>
      <MonaCloset />
      <div className="ui-set-row">
        <button type="button" className="btn" disabled={placedDefault} onClick={() => void onReset()}>
          Reset outfit
        </button>
      </div>
      <div className="hat-slot">
        <div className="hat-zoom">
          <div className="hat-fab" data-skin={theme}>
            <div className="hat-face">
              <img className="hat-cat" src={CAT} alt="" draggable={false} decoding="async" />
              <MonaLook editing />
            </div>
            <span className="hat-x" aria-hidden="true">
              ×
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
