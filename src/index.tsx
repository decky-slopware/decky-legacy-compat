import { PanelSection, PanelSectionRow, staticClasses } from "@decky/ui";
import { definePlugin } from "@decky/api";
import { useEffect, useReducer } from "react";
import { FaPuzzlePiece } from "react-icons/fa";
import { install, status, subscribe, uninstall } from "./shim";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <PanelSectionRow>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1em" }}>
        <span>{label}</span>
        <span style={{ opacity: 0.7, textAlign: "right" }}>{value}</span>
      </div>
    </PanelSectionRow>
  );
}

function Content() {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribe(rerender), []);

  const retried = Object.entries(status.retried);
  const hits = new Map<string, number>();
  for (const h of status.fallbackHits) hits.set(h.plugin, (hits.get(h.plugin) ?? 0) + 1);

  return (
    <>
      <PanelSection title="Shims">
        {Object.entries(status.shims).map(([id, ok]) => (
          <Row key={id} label={id} value={ok ? "active" : "not found"} />
        ))}
      </PanelSection>
      <PanelSection title="Reloaded plugins">
        {retried.length ? (
          retried.map(([name, state]) => <Row key={name} label={name} value={state} />)
        ) : (
          <Row label="None needed" value="" />
        )}
      </PanelSection>
      {hits.size > 0 && (
        <PanelSection title="Scope fallback hits">
          {[...hits].map(([plugin, n]) => (
            <Row key={plugin} label={plugin} value={String(n)} />
          ))}
        </PanelSection>
      )}
    </>
  );
}

export default definePlugin(() => {
  try {
    install();
  } catch (e) {
    console.error("[Legacy Compat] install failed", e);
  }
  return {
    name: "Legacy Compat",
    titleView: <div className={staticClasses.Title}>Legacy Compat</div>,
    content: <Content />,
    icon: <FaPuzzlePiece />,
    onDismount: uninstall,
  };
});
