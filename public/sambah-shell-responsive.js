(() => {
  const MOBILE_BREAKPOINT_PX = 820;
  const mobileQuery = `(max-width: ${MOBILE_BREAKPOINT_PX}px)`;
  if (typeof window.renderSambahShell !== "function") return;

  const media = window.matchMedia?.(mobileQuery);
  if (!(media?.matches ?? window.innerWidth <= MOBILE_BREAKPOINT_PX)) {
    window.renderSambahShell("atendimento");
  }
  media?.addEventListener?.("change", ({ matches }) => {
    if (!matches) {
      window.renderSambahShell("atendimento");
      return;
    }
    document.querySelector(".sambah-shell")?.remove();
    document.body.classList.remove("sambah-shell-mounted", "sambah-shell-collapsed");
  });
})();
