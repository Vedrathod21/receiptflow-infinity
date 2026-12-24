/* ReceiptFlow Infinity — Enterprise Client Controller */

(function () {
  const CHANNEL_LABELS = {
    pdf_upload: "PDF upload",
    mobile_photo: "Mobile photo",
    paper_scan: "Paper scan",
    email_attachment: "Email",
    cloud_drive: "Cloud drive",
    api_ingest: "API ingest",
    unknown: "Text / other",
  };

  const STATUS_META = {
    verified: { label: "Verified", cls: "text-ok" },
    matched: { label: "Matched", cls: "text-ok" },
    partial: { label: "Needs review", cls: "text-warn" },
    unmatched: { label: "Unmatched", cls: "text-muted" },
    rejected: { label: "Rejected", cls: "text-bad" },
    normalized: { label: "Normalized", cls: "text-gold" },
    raw: { label: "Raw", cls: "text-muted" },
  };

  const VIEW_TITLES = {
    dashboard: "Dashboard",
    ledger: "Ledger Queue",
    intake: "Batch Intake",
    financials: "Expenses & Budgets",
    anomalies: "Anomalies",
    assistant: "AI Assistant",
    automation: "Automation & Integrations",
    reports: "Reports & Audit",
  };

  const SUGGESTED_PROMPTS = [
    "Show my unmatched receipts",
    "Which project has the highest spending?",
    "Summarize open anomaly and policy review flags",
    "Explain budget utilization and deviations",
    "Generate this month's reconciliation summary",
  ];

  const appState = {
    data: null,
    activeView: "dashboard",
    finTab: "expenses",
    statusFilter: "all",
    channelFilter: "all",
    anomalyFilter: "open",
    searchQuery: "",
    selectedReceiptId: null,
    stagedFiles: [],
    samples: [],
    chatHistory: [],
    authToken: null,
    authStatus: { auth_mode: "open_preview", setup_available: true, env_passcode_active: false, user_count: 0 },
    user: null,
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  function formatMoney(val, currency = "USD") {
    if (val === null || val === undefined || val === "") return "—";
    const num = Number(val);
    if (!Number.isFinite(num)) return "—";
    const sym = currency === "EUR" ? "€" : currency === "GBP" ? "£" : currency === "CAD" ? "C$" : "$";
    return `${sym}${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function shortTime(iso) {
    if (!iso) return "—";
    return iso.replace("T", " ").slice(0, 16);
  }

  function showNotice(msg, kind = "info") {
    const bar = document.getElementById("notice-bar");
    if (!msg) {
      bar.className = "notice hidden";
      bar.textContent = "";
      return;
    }
    bar.className = `notice ${kind}`;
    bar.textContent = "";
    bar.appendChild(el("span", "", msg));
    const close = el("button", "btn btn-quiet", "Dismiss");
    close.type = "button";
    close.addEventListener("click", () => showNotice(""));
    bar.appendChild(close);
  }

  async function api(url, opts = {}) {
    const authHeader = appState.authToken ? { Authorization: `Bearer ${appState.authToken}` } : {};
    const res = await fetch(url, {
      ...opts,
      headers: {
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...authHeader,
        ...(opts.headers || {}),
      },
    });
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (res.status === 401 && url !== "/api/auth/login" && url !== "/api/auth/setup") {
      openAuthModal();
    }
    if (!res.ok) throw new Error(payload?.error || `Request failed (HTTP ${res.status})`);
    return payload;
  }

  function buildFilteredExportUrl(url) {
    if (!url.startsWith("/api/export/") || url === "/api/export/backup") return url;
    const params = new URLSearchParams();
    const from = document.getElementById("export-from")?.value || "";
    const to = document.getElementById("export-to")?.value || "";
    const proj = document.getElementById("export-project")?.value || "";
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (proj) params.set("project_id", proj);
    const qs = params.toString();
    return qs ? `${url}?${qs}` : url;
  }

  async function downloadWithAuth(url, filename, openInTab = false) {
    try {
      const authHeader = appState.authToken ? { Authorization: `Bearer ${appState.authToken}` } : {};
      const res = await fetch(buildFilteredExportUrl(url), { headers: authHeader });
      if (res.status === 401) { openAuthModal(); throw new Error("Please sign in to export files."); }
      if (!res.ok) {
        let msg = `Export failed (HTTP ${res.status})`;
        try { const j = await res.json(); if (j.error) msg = j.error; } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      if (openInTab) {
        const win = window.open(objUrl, "_blank", "noopener");
        if (!win) {
          const a = document.createElement("a"); a.href = objUrl; a.download = filename; a.click();
        }
        setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
      } else {
        const a = document.createElement("a");
        a.href = objUrl; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 10_000);
      }
    } catch (err) {
      showNotice(err.message, "error");
    }
  }

  // Theme
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("btn-theme-toggle").textContent = theme === "dark" ? "Light" : "Dark";
    const realmBtn = document.getElementById("btn-light-realm");
    if (realmBtn) realmBtn.textContent = theme === "dark" ? "Discover Light Realm" : "Return to Midnight";
    try { localStorage.setItem("rf_theme", theme); } catch {}
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    applyTheme(cur === "dark" ? "light" : "dark");
  }

  function setView(view) {
    appState.activeView = view;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-view") === view);
    });
    for (const name of Object.keys(VIEW_TITLES)) {
      document.getElementById(`view-${name}`).classList.toggle("hidden", name !== view);
    }
    document.getElementById("breadcrumb-current").textContent = VIEW_TITLES[view] || view;
    document.getElementById("sidebar").classList.remove("open");
  }

  function setFinTab(tab) {
    appState.finTab = tab;
    document.querySelectorAll("[data-fin-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-fin-tab") === tab);
    });
    for (const t of ["expenses", "projects", "departments", "budgets", "policies", "periods"]) {
      document.getElementById(`fin-${t}`).classList.toggle("hidden", t !== tab);
    }
  }

  function closeAllOverlays() {
    appState.selectedReceiptId = null;
    document.getElementById("receipt-drawer").classList.remove("open");
    document.getElementById("expense-drawer").classList.remove("open");
    document.getElementById("notif-drawer").classList.remove("open");
    document.getElementById("cmd-modal").classList.add("hidden");
    document.getElementById("auth-modal").classList.add("hidden");
    document.getElementById("drawer-backdrop").classList.remove("open");
    renderLedgerTable();
  }

  function renderAll() {
    if (!appState.data) return;
    const { receipts, expenses, anomalies, notifications } = appState.data;
    const openAnm = anomalies.filter((a) => a.status === "open").length;
    const unreadNotif = notifications.filter((n) => !n.read).length;

    document.getElementById("nav-count-receipts").textContent = String(receipts.length);
    document.getElementById("nav-count-expenses").textContent = String(expenses.length);
    document.getElementById("nav-count-anomalies").textContent = openAnm > 0 ? String(openAnm) : "";
    document.getElementById("nav-count-staged").textContent = appState.stagedFiles.length > 0 ? String(appState.stagedFiles.length) : "";
    document.getElementById("notif-unread-count").textContent = unreadNotif > 0 ? `(${unreadNotif})` : "";

    renderDashboard();
    renderLedgerTable();
    renderFinancials();
    renderAnomalies();
    renderAssistantMeta();
    renderAutomationAndIntegrations();
    renderReportsAndAudit();
    renderNotificationsDrawer();
  }

  // 1. DASHBOARD
  function renderDashboard() {
    const { analytics, anomalies, audit_logs } = appState.data;
    const t = analytics.totals;

    const strip = document.getElementById("dash-metrics");
    strip.textContent = "";
    const cards = [
      { label: "Total Expenses", value: formatMoney(t.total_expenses_amount), meta: `${t.expense_count} records · ${formatMoney(t.total_tax_captured)} tax`, cls: "" },
      { label: "Reconciled Rate", value: `${t.reconciliation_rate_pct}%`, meta: `${t.reconciled_count} of ${t.receipt_count} receipts`, cls: t.reconciliation_rate_pct >= 65 ? "text-ok" : "text-gold" },
      { label: "Pending Review", value: String(t.unmatched_count + t.pending_approvals), meta: `${t.unmatched_count} unmatched · quality ${t.avg_document_quality}/100`, cls: "text-warn" },
      { label: "Open Review Flags", value: String(t.open_anomalies), meta: `${t.high_anomalies} high severity`, cls: t.high_anomalies > 0 ? "text-bad" : "text-ok" },
    ];
    for (const c of cards) {
      const cell = el("div", "metric-cell");
      cell.appendChild(el("div", "metric-label", c.label));
      cell.appendChild(el("div", `metric-value ${c.cls}`, c.value));
      cell.appendChild(el("div", "metric-meta", c.meta));
      strip.appendChild(cell);
    }

    // Monthly SVG Bar Chart
    const mWrap = document.getElementById("chart-monthly");
    mWrap.textContent = "";
    const trend = analytics.monthly_trend || [];
    if (trend.length === 0) {
      mWrap.appendChild(el("div", "text-muted", "No monthly data yet."));
    } else {
      const maxVal = Math.max(1, ...trend.flatMap((d) => [d.expenses, d.receipts]));
      const W = 540, H = 200, padL = 52, padB = 30, padT = 14, padR = 16;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "svg-chart", role: "img", "aria-label": "Monthly spend chart" });

      for (let i = 0; i <= 3; i++) {
        const y = padT + (plotH / 3) * i;
        const val = maxVal * (1 - i / 3);
        svg.appendChild(svgEl("line", { x1: padL, y1: y, x2: W - padR, y2: y, stroke: "var(--border)", "stroke-width": 1 }));
        const lbl = svgEl("text", { x: padL - 6, y: y + 4, "text-anchor": "end", fill: "var(--muted)", "font-size": 10, "font-family": "IBM Plex Mono" });
        lbl.textContent = `$${Math.round(val)}`;
        svg.appendChild(lbl);
      }

      const slotW = plotW / trend.length;
      const barW = Math.min(28, slotW * 0.3);
      trend.forEach((d, idx) => {
        const cx = padL + slotW * idx + slotW / 2;
        const expH = (d.expenses / maxVal) * plotH;
        const recH = (d.receipts / maxVal) * plotH;
        const b1 = svgEl("rect", { x: cx - barW - 2, y: padT + plotH - expH, width: barW, height: Math.max(2, expH), rx: 2, fill: "var(--blue)" });
        const b2 = svgEl("rect", { x: cx + 2, y: padT + plotH - recH, width: barW, height: Math.max(2, recH), rx: 2, fill: "var(--gold)" });
        svg.appendChild(b1);
        svg.appendChild(b2);
        const ml = svgEl("text", { x: cx, y: H - 10, "text-anchor": "middle", fill: "var(--muted)", "font-size": 11, "font-family": "IBM Plex Mono" });
        ml.textContent = d.month;
        svg.appendChild(ml);
      });
      mWrap.appendChild(svg);

      const legend = el("div", "text-muted");
      legend.style.cssText = "display:flex;gap:16px;font-size:12px;margin-top:8px";
      const l1 = el("span", "", "■ Expenses"); l1.style.color = "var(--blue)";
      const l2 = el("span", "", "■ Receipts"); l2.style.color = "var(--gold)";
      legend.appendChild(l1); legend.appendChild(l2);
      mWrap.appendChild(legend);
    }

    // Funnel bars
    const fWrap = document.getElementById("chart-funnel");
    fWrap.textContent = "";
    const funnelMax = Math.max(1, ...analytics.reconciliation_funnel.map((s) => s.count));
    for (const s of analytics.reconciliation_funnel) {
      const row = el("div", "");
      row.style.marginBottom = "12px";
      const top = el("div", "");
      top.style.cssText = "display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:5px";
      top.appendChild(el("span", "", s.stage));
      top.appendChild(el("span", "mono", String(s.count)));
      const track = el("div", "bar-track");
      const cls = s.stage === "Verified" || s.stage === "Auto-Matched" ? "ok" : s.stage === "Needs Review" ? "warn" : s.stage === "Unmatched" ? "bad" : "blue";
      const fill = el("div", `bar-fill ${cls}`);
      fill.style.width = `${Math.round((s.count / funnelMax) * 100)}%`;
      track.appendChild(fill);
      row.appendChild(top); row.appendChild(track);
      fWrap.appendChild(row);
    }

    // Categories
    const cWrap = document.getElementById("chart-categories");
    cWrap.textContent = "";
    const catMax = Math.max(1, ...analytics.by_category.map((c) => c.amount));
    for (const c of analytics.by_category.slice(0, 6)) {
      const row = el("div", "");
      row.style.marginBottom = "11px";
      const top = el("div", "");
      top.style.cssText = "display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px";
      top.appendChild(el("span", "", `${c.category} · ${c.count}`));
      top.appendChild(el("span", "mono", formatMoney(c.amount)));
      const track = el("div", "bar-track");
      const fill = el("div", "bar-fill");
      fill.style.width = `${Math.round((c.amount / catMax) * 100)}%`;
      track.appendChild(fill);
      row.appendChild(top); row.appendChild(track);
      cWrap.appendChild(row);
    }

    // Open anomalies snippet
    const aWrap = document.getElementById("dash-anomalies-list");
    aWrap.textContent = "";
    const openFlags = anomalies.filter((a) => a.status === "open").slice(0, 4);
    if (openFlags.length === 0) {
      aWrap.appendChild(el("div", "empty-state", "No open anomaly flags."));
    } else {
      for (const a of openFlags) {
        const row = el("div", "list-row");
        const left = el("div");
        const tLine = el("div", "cell-primary", a.title);
        left.appendChild(tLine);
        left.appendChild(el("div", "cell-sub", a.description));
        row.appendChild(left);
        const sevCls = a.severity === "high" ? "text-bad" : a.severity === "medium" ? "text-warn" : "text-muted";
        row.appendChild(el("span", `mono ${sevCls}`, a.severity));
        aWrap.appendChild(row);
      }
    }

    // Channel quality
    const chWrap = document.getElementById("chart-channels");
    chWrap.textContent = "";
    for (const ch of analytics.by_channel) {
      const row = el("div", "");
      row.style.marginBottom = "11px";
      const top = el("div", "");
      top.style.cssText = "display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px";
      top.appendChild(el("span", "", `${CHANNEL_LABELS[ch.channel] || ch.channel} · ${ch.count} docs`));
      top.appendChild(el("span", "mono", `${ch.avg_quality}/100`));
      const track = el("div", "bar-track");
      const fill = el("div", `bar-fill ${ch.avg_quality >= 75 ? "ok" : "warn"}`);
      fill.style.width = `${ch.avg_quality}%`;
      track.appendChild(fill);
      row.appendChild(top); row.appendChild(track);
      chWrap.appendChild(row);
    }

    // Recent activity
    const actWrap = document.getElementById("dash-activity-list");
    actWrap.textContent = "";
    for (const log of audit_logs.slice(0, 5)) {
      const row = el("div", "list-row");
      const left = el("div");
      left.appendChild(el("div", "cell-primary", log.summary));
      left.appendChild(el("div", "cell-sub", `${log.actor} · ${shortTime(log.timestamp)}`));
      row.appendChild(left);
      actWrap.appendChild(row);
    }
  }

  // 2. LEDGER QUEUE
  function getFilteredReceipts() {
    const { receipts, expenses, projects } = appState.data;
    const projMap = new Map(projects.map((p) => [p.id, p]));
    const expMap = new Map(expenses.map((e) => [e.id, e]));
    const q = appState.searchQuery.trim().toLowerCase();

    return receipts.filter((r) => {
      if (appState.statusFilter === "duplicates") {
        if (!r.duplicate_of) return false;
      } else if (appState.statusFilter !== "all" && r.status !== appState.statusFilter) return false;
      if (appState.channelFilter !== "all" && r.source_channel !== appState.channelFilter) return false;
      if (q) {
        const proj = r.matched_project_id ? projMap.get(r.matched_project_id) : null;
        const exp = r.matched_expense_id ? expMap.get(r.matched_expense_id) : null;
        const hay = [r.merchant, r.original_filename, r.canonical_filename, r.transaction_ref, r.category, proj?.code, exp?.description]
          .filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderLedgerTable() {
    const tbody = document.getElementById("ledger-tbody");
    tbody.textContent = "";
    const filtered = getFilteredReceipts();
    const { expenses, projects } = appState.data;
    const projMap = new Map(projects.map((p) => [p.id, p]));
    const expMap = new Map(expenses.map((e) => [e.id, e]));

    if (filtered.length === 0) {
      const tr = document.createElement("tr");
      const td = el("td", "empty-state");
      td.colSpan = 8;
      td.appendChild(el("h3", "", "No receipts match the current filter"));
      td.appendChild(el("p", "", "Adjust your filter or upload documents in Batch Intake."));
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const r of filtered) {
      const tr = el("tr", `clickable ${appState.selectedReceiptId === r.id ? "selected" : ""}`);
      tr.addEventListener("click", () => openReceiptDrawer(r.id));

      const mTd = document.createElement("td");
      const tLine = el("div", "cell-primary", r.merchant || r.original_filename || "Untitled");
      if (r.duplicate_of) tLine.appendChild(el("span", "text-bad", " · Duplicate"));
      if (r.is_refund) tLine.appendChild(el("span", "text-warn", " · Refund"));
      mTd.appendChild(tLine);
      mTd.appendChild(el("div", "cell-sub mono", r.canonical_filename));
      tr.appendChild(mTd);

      tr.appendChild(el("td", "text-muted", CHANNEL_LABELS[r.source_channel] || r.source_channel));
      tr.appendChild(el("td", "mono text-muted", r.transaction_date || "Undated"));
      tr.appendChild(el("td", "num", r.total ? formatMoney(r.total.amount, r.currency) : "—"));
      const qCls = r.document_quality_score >= 80 ? "text-ok" : r.document_quality_score >= 55 ? "text-warn" : "text-bad";
      tr.appendChild(el("td", `num ${qCls}`, `${r.document_quality_score}%`));

      const sMeta = STATUS_META[r.status] || { label: r.status, cls: "text-muted" };
      const sTd = document.createElement("td");
      sTd.appendChild(el("span", sMeta.cls, sMeta.label));
      tr.appendChild(sTd);

      tr.appendChild(el("td", "num text-muted", r.match_score > 0 ? `${Math.round(r.match_score * 100)}%` : "—"));

      const lTd = document.createElement("td");
      const exp = r.matched_expense_id ? expMap.get(r.matched_expense_id) : null;
      const proj = r.matched_project_id ? projMap.get(r.matched_project_id) : null;
      if (exp) {
        lTd.appendChild(el("div", "cell-primary", exp.description));
        lTd.appendChild(el("div", "cell-sub mono", `${proj?.code || "UNASSIGNED"} · ${exp.id}`));
      } else {
        lTd.appendChild(el("span", "text-muted", proj ? proj.code : "Unassigned"));
      }
      tr.appendChild(lTd);
      tbody.appendChild(tr);
    }
  }

  // 3. FINANCIALS
  function renderFinancials() {
    const { expenses, projects, departments, receipts, budgets, policies, analytics } = appState.data;
    const projMap = new Map(projects.map((p) => [p.id, p]));

    // Populate dropdowns
    const expProj = document.getElementById("exp-project");
    expProj.textContent = "";
    expProj.appendChild(el("option", "", "Unassigned")).value = "";
    for (const p of projects) {
      const o = el("option", "", `${p.code} — ${p.name}`); o.value = p.id; expProj.appendChild(o);
    }
    const prjDept = document.getElementById("prj-dept");
    prjDept.textContent = "";
    prjDept.appendChild(el("option", "", "Unassigned")).value = "";
    for (const d of departments) {
      const o = el("option", "", `${d.code} — ${d.name}`); o.value = d.id; prjDept.appendChild(o);
    }

    // Expenses table with multi-receipt partial coverage & approval/reimbursement
    const coverageMap = appState.data.expense_coverage || {};
    const eBody = document.getElementById("expenses-tbody");
    eBody.textContent = "";
    for (const exp of expenses) {
      const tr = document.createElement("tr");
      const proj = exp.project_id ? projMap.get(exp.project_id) : null;
      const cov = coverageMap[exp.id];
      const dTd = document.createElement("td");
      dTd.appendChild(el("div", "cell-primary", exp.description));
      const metaBits = [exp.id];
      if (exp.transaction_ref) metaBits.push(exp.transaction_ref);
      if (exp.is_recurring) metaBits.push("recurring");
      dTd.appendChild(el("div", "cell-sub mono", metaBits.join(" · ")));
      tr.appendChild(dTd);
      tr.appendChild(el("td", "", exp.merchant_hint || "—"));
      tr.appendChild(el("td", "mono text-gold", proj?.code || "UNASSIGNED"));
      tr.appendChild(el("td", "mono text-muted", exp.expense_date));
      tr.appendChild(el("td", "text-muted", exp.category || "General"));
      tr.appendChild(el("td", "num", formatMoney(exp.amount.amount, exp.amount.currency)));

      const cTd = document.createElement("td");
      if (!cov || cov.coverage_state === "missing") {
        cTd.appendChild(el("span", "text-muted", "Missing receipt"));
      } else if (cov.coverage_state === "covered") {
        cTd.appendChild(el("span", "text-ok", `Covered (${cov.linked_receipt_count})`));
      } else if (cov.coverage_state === "partial") {
        cTd.appendChild(el("span", "text-warn", `Partial (${formatMoney(cov.linked_total, exp.amount.currency)})`));
      } else {
        cTd.appendChild(el("span", "text-bad", `Over (${formatMoney(cov.linked_total, exp.amount.currency)})`));
      }
      tr.appendChild(cTd);

      const apTd = document.createElement("td");
      const apCls = exp.approval_status === "approved" || exp.approval_status === "auto_approved" ? "text-ok" : exp.approval_status === "rejected" ? "text-bad" : "text-muted";
      apTd.appendChild(el("div", apCls, exp.approval_status));
      if (exp.reimbursement_status && exp.reimbursement_status !== "none") {
        apTd.appendChild(el("div", "cell-sub mono", `reimb: ${exp.reimbursement_status}`));
      }
      tr.appendChild(apTd);

      const aTd = document.createElement("td"); aTd.style.cssText = "text-align:right;white-space:nowrap";
      const editBtn = el("button", "btn btn-quiet", "Edit");
      editBtn.addEventListener("click", () => openExpenseDrawer(exp.id));
      const del = el("button", "btn btn-quiet", "Delete");
      del.addEventListener("click", async () => {
        try {
          appState.data = await api(`/api/expenses/${encodeURIComponent(exp.id)}`, { method: "DELETE" });
          renderAll();
          showNotice(`Deleted expense ${exp.id}.`, "success");
        } catch (err) { showNotice(err.message, "error"); }
      });
      aTd.appendChild(editBtn); aTd.appendChild(del); tr.appendChild(aTd);
      eBody.appendChild(tr);
    }

    // Projects
    const pGrid = document.getElementById("projects-grid");
    pGrid.textContent = "";
    for (const p of analytics.by_project) {
      const card = el("div", "card-pad");
      card.appendChild(el("div", "mono text-gold", p.code));
      card.appendChild(el("div", "surface-title", p.name));
      const row = el("div", ""); row.style.cssText = "display:flex;justify-content:space-between;font-size:12px";
      row.appendChild(el("span", "text-muted", "Receipt coverage"));
      row.appendChild(el("span", "mono", `${p.coverage_pct}%`));
      card.appendChild(row);
      const tr = el("div", "bar-track");
      const fl = el("div", `bar-fill ${p.coverage_pct >= 80 ? "ok" : ""}`); fl.style.width = `${p.coverage_pct}%`;
      tr.appendChild(fl); card.appendChild(tr);
      card.appendChild(el("div", "mono text-muted", `Spend ${formatMoney(p.spend)} / Budget ${p.budget > 0 ? formatMoney(p.budget) : "Unset"}`));
      pGrid.appendChild(card);
    }

    // Departments
    const dGrid = document.getElementById("departments-grid");
    dGrid.textContent = "";
    for (const d of analytics.by_department) {
      const card = el("div", "card-pad");
      card.appendChild(el("div", "mono text-gold", d.code));
      card.appendChild(el("div", "surface-title", d.name));
      const pct = d.budget > 0 ? Math.min(100, Math.round((d.spend / d.budget) * 100)) : 0;
      const tr = el("div", "bar-track");
      const fl = el("div", `bar-fill ${pct >= 90 ? "bad" : "blue"}`); fl.style.width = `${pct}%`;
      tr.appendChild(fl); card.appendChild(tr);
      card.appendChild(el("div", "mono text-muted", `${d.expense_count} expenses · ${formatMoney(d.spend)} / ${d.budget > 0 ? formatMoney(d.budget) : "Unset"}`));
      dGrid.appendChild(card);
    }

    // Budgets
    const bGrid = document.getElementById("budgets-grid");
    bGrid.textContent = "";
    for (const b of analytics.budget_utilization) {
      const card = el("div", "card-pad");
      const hd = el("div", ""); hd.style.cssText = "display:flex;justify-content:space-between;align-items:center";
      hd.appendChild(el("div", "surface-title", b.name));
      const rm = el("button", "btn btn-quiet", "Remove");
      rm.addEventListener("click", async () => {
        try {
          appState.data = await api(`/api/budgets/${encodeURIComponent(b.id)}`, { method: "DELETE" });
          renderAll();
        } catch (err) { showNotice(err.message, "error"); }
      });
      hd.appendChild(rm);
      card.appendChild(hd);
      card.appendChild(el("div", "text-muted", `${b.scope_type} · ${b.period} · Alert at ${b.alert_threshold_pct}%`));
      const tr = el("div", "bar-track");
      const fl = el("div", `bar-fill ${b.pct >= 100 ? "bad" : b.pct >= b.alert_threshold_pct ? "warn" : "ok"}`);
      fl.style.width = `${Math.min(100, b.pct)}%`;
      tr.appendChild(fl); card.appendChild(tr);
      card.appendChild(el("div", "mono", `${formatMoney(b.spent)} / ${formatMoney(b.limit)} (${b.pct}%)`));
      bGrid.appendChild(card);
    }

    // Policies
    const polWrap = document.getElementById("policies-container");
    polWrap.textContent = "";
    for (const pol of policies) {
      const card = el("div", "card-pad");
      card.appendChild(el("div", "surface-title", pol.name));
      const f1 = el("div", "form-row");
      const wMax = el("div"); wMax.appendChild(el("label", "field-label", "Max Single Receipt ($)"));
      const iMax = el("input", "field-input mono"); iMax.type = "number"; iMax.style.width = "100%"; iMax.value = pol.max_amount.amount;
      wMax.appendChild(iMax);
      const wReq = el("div"); wReq.appendChild(el("label", "field-label", "Receipt Required Above ($)"));
      const iReq = el("input", "field-input mono"); iReq.type = "number"; iReq.style.width = "100%"; iReq.value = pol.require_receipt_above.amount;
      wReq.appendChild(iReq);
      f1.appendChild(wMax); f1.appendChild(wReq);
      card.appendChild(f1);

      const f2 = el("div", "form-row");
      const wCur = el("div"); wCur.appendChild(el("label", "field-label", "Allowed Currencies (comma)"));
      const iCur = el("input", "field-input mono"); iCur.style.width = "100%"; iCur.value = pol.allowed_currencies.join(", ");
      wCur.appendChild(iCur);
      const wAuto = el("div"); wAuto.appendChild(el("label", "field-label", "Auto-Approve Below ($)"));
      const iAuto = el("input", "field-input mono"); iAuto.type = "number"; iAuto.style.width = "100%";
      iAuto.value = pol.auto_approve_high_confidence_below ? pol.auto_approve_high_confidence_below.amount : "";
      wAuto.appendChild(iAuto);
      f2.appendChild(wCur); f2.appendChild(wAuto);
      card.appendChild(f2);

      const saveBtn = el("button", "btn", "Save Policy & Re-check");
      saveBtn.addEventListener("click", async () => {
        try {
          appState.data = await api(`/api/policies/${encodeURIComponent(pol.id)}`, {
            method: "PATCH",
            body: JSON.stringify({
              max_amount: Number(iMax.value),
              require_receipt_above: Number(iReq.value),
              allowed_currencies: iCur.value.split(",").map((c) => c.trim()).filter(Boolean),
              auto_approve_high_confidence_below: iAuto.value ? Number(iAuto.value) : null,
            }),
          });
          renderAll();
          showNotice("Updated spend policy and refreshed anomaly flags.", "success");
        } catch (err) { showNotice(err.message, "error"); }
      });
      card.appendChild(saveBtn);
      polWrap.appendChild(card);
    }

    // Financial Periods
    const perWrap = document.getElementById("periods-list");
    perWrap.textContent = "";
    const periods = appState.data.periods || [];
    if (!periods.length) {
      perWrap.appendChild(el("div", "empty-state", "No financial periods detected yet."));
    } else {
      for (const per of periods) {
        const row = el("div", "list-row");
        const left = el("div");
        left.appendChild(el("div", "cell-primary mono", per.period));
        left.appendChild(
          el(
            "div",
            "cell-sub",
            per.status === "closed"
              ? `Closed on ${shortTime(per.closed_at)} by ${per.closed_by || "Admin"}`
              : "Open for edits, matching, and new entries"
          )
        );
        row.appendChild(left);
        const btn = el(
          "button",
          `toggle-btn ${per.status === "closed" ? "" : "on"}`,
          per.status === "closed" ? "Closed — Reopen" : "Open — Close Period"
        );
        btn.addEventListener("click", async () => {
          const action = per.status === "closed" ? "reopen" : "close";
          try {
            appState.data = await api(`/api/periods/${encodeURIComponent(per.period)}/${action}`, { method: "POST" });
            renderAll();
            showNotice(`${action === "close" ? "Closed" : "Reopened"} financial period ${per.period}.`, "success");
          } catch (err) { showNotice(err.message, "error"); }
        });
        row.appendChild(btn);
        perWrap.appendChild(row);
      }
    }
  }

  // 4. ANOMALIES
  function renderAnomalies() {
    const wrap = document.getElementById("anomalies-list");
    wrap.textContent = "";
    const filtered = appState.data.anomalies.filter((a) => {
      if (appState.anomalyFilter === "open") return a.status === "open";
      if (appState.anomalyFilter === "high") return a.severity === "high";
      if (appState.anomalyFilter === "resolved") return a.status !== "open";
      return true;
    });
    if (filtered.length === 0) {
      wrap.appendChild(el("div", "empty-state", "No review flags in this view."));
      return;
    }
    for (const a of filtered) {
      const row = el("div", "list-row");
      const left = el("div");
      const sevCls = a.severity === "high" ? "text-bad" : a.severity === "medium" ? "text-warn" : "text-muted";
      const hd = el("div", "cell-primary");
      hd.appendChild(el("span", `mono ${sevCls}`, a.severity.toUpperCase()));
      hd.appendChild(el("span", "", ` · ${a.title}`));
      left.appendChild(hd);
      left.appendChild(el("div", "cell-sub", a.description));
      left.lastChild.style.whiteSpace = "normal";
      left.lastChild.style.maxWidth = "72ch";
      row.appendChild(left);

      const actions = el("div", ""); actions.style.cssText = "display:flex;gap:6px;flex-shrink:0";
      if (a.receipt_id) {
        const inspect = el("button", "btn btn-quiet", "Inspect");
        inspect.addEventListener("click", () => { setView("ledger"); openReceiptDrawer(a.receipt_id); });
        actions.appendChild(inspect);
      }
      if (a.status === "open") {
        const resBtn = el("button", "btn btn-secondary", "Resolve");
        resBtn.addEventListener("click", async () => {
          appState.data = await api(`/api/anomalies/${encodeURIComponent(a.id)}`, { method: "PATCH", body: JSON.stringify({ status: "resolved" }) });
          renderAll();
        });
        actions.appendChild(resBtn);
        const disBtn = el("button", "btn btn-quiet", "Dismiss");
        disBtn.addEventListener("click", async () => {
          appState.data = await api(`/api/anomalies/${encodeURIComponent(a.id)}`, { method: "PATCH", body: JSON.stringify({ status: "dismissed" }) });
          renderAll();
        });
        actions.appendChild(disBtn);
      } else {
        actions.appendChild(el("span", "text-muted", a.status));
      }
      row.appendChild(actions);
      wrap.appendChild(row);
    }
  }

  // 5. AI ASSISTANT
  function renderAssistantMeta() {
    const status = document.getElementById("ai-status-text");
    status.textContent = appState.data.ai_enabled
      ? "Connected · gemini-helium"
      : "Requires GEMINI_API_KEY in Settings > Secrets";
    status.className = appState.data.ai_enabled ? "text-ok" : "text-warn";

    const sp = document.getElementById("suggested-prompts");
    if (sp.children.length === 0) {
      for (const prompt of SUGGESTED_PROMPTS) {
        const b = el("button", "btn btn-quiet", prompt);
        b.type = "button";
        b.style.border = "1px solid var(--border)";
        b.addEventListener("click", () => {
          document.getElementById("chat-input").value = prompt;
          sendAssistantQuery(prompt);
        });
        sp.appendChild(b);
      }
    }

    const log = document.getElementById("chat-log");
    log.textContent = "";
    if (appState.chatHistory.length === 0) {
      log.appendChild(el("div", "empty-state", "Ask a question about your receipts, expenses, anomalies, or budgets. Every answer cites actual ledger records."));
      return;
    }
    for (const msg of appState.chatHistory) {
      const box = el("div", `chat-msg ${msg.role === "user" ? "user" : ""}`);
      box.appendChild(el("div", "chat-msg-role", msg.role === "user" ? "You" : "ReceiptFlow Assistant"));
      box.appendChild(el("div", "", msg.text));
      if (msg.citations && msg.citations.length > 0) {
        const citRow = el("div", "chat-citations");
        for (const c of msg.citations) {
          const btn = el("button", "cite-link", `${c.type}:${c.label || c.id.slice(0, 8)}`);
          btn.type = "button";
          btn.addEventListener("click", () => {
            if (c.type === "receipt") { setView("ledger"); openReceiptDrawer(c.id); }
            else if (c.type === "anomaly") setView("anomalies");
            else setView("financials");
          });
          citRow.appendChild(btn);
        }
        box.appendChild(citRow);
      }
      log.appendChild(box);
    }
    log.scrollTop = log.scrollHeight;
  }

  async function sendAssistantQuery(question) {
    appState.chatHistory.push({ role: "user", text: question });
    renderAssistantMeta();
    const submit = document.getElementById("chat-submit");
    submit.disabled = true;
    try {
      const reply = await api("/api/ai/ask", { method: "POST", body: JSON.stringify({ question }) });
      appState.chatHistory.push({ role: "assistant", text: reply.answer, citations: reply.citations || [] });
    } catch (err) {
      appState.chatHistory.push({ role: "assistant", text: `Error: ${err.message}` });
    } finally {
      submit.disabled = false;
      renderAssistantMeta();
    }
  }

  // 6. AUTOMATION & INTEGRATIONS
  function renderAutomationAndIntegrations() {
    const aWrap = document.getElementById("automations-list");
    aWrap.textContent = "";
    for (const rule of appState.data.automations) {
      const row = el("div", "list-row");
      const left = el("div");
      left.appendChild(el("div", "cell-primary", rule.name));
      left.appendChild(el("div", "cell-sub", `${rule.trigger} → ${rule.action}`));
      left.lastChild.style.whiteSpace = "normal";
      left.appendChild(el("div", "cell-sub mono", `Condition: ${rule.condition} · Runs: ${rule.runs_count}`));
      row.appendChild(left);

      const tog = el("button", `toggle-btn ${rule.enabled ? "on" : ""}`, rule.enabled ? "Enabled" : "Paused");
      tog.addEventListener("click", async () => {
        appState.data = await api(`/api/automations/${encodeURIComponent(rule.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ enabled: !rule.enabled }),
        });
        renderAll();
      });
      row.appendChild(tog);
      aWrap.appendChild(row);
    }

    const iWrap = document.getElementById("integrations-list");
    iWrap.textContent = "";
    for (const conn of appState.data.integrations) {
      const row = el("div", "list-row");
      const left = el("div");
      left.appendChild(el("div", "cell-primary", conn.name));
      left.appendChild(el("div", "cell-sub", conn.description));
      left.lastChild.style.whiteSpace = "normal";
      left.appendChild(el("div", "cell-sub mono", `Env: ${conn.env_keys.join(", ")}`));
      row.appendChild(left);
      row.appendChild(
        el("span", conn.status === "connected" ? "text-ok" : "text-muted", conn.status === "connected" ? "Connected" : "Requires config")
      );
      iWrap.appendChild(row);
    }

    // Workspace Security & Access summary
    const secBody = document.getElementById("security-panel-body");
    if (secBody) {
      secBody.textContent = "";
      const st = appState.authStatus || {};
      const accessBtn = document.getElementById("btn-access");
      if (accessBtn) {
        accessBtn.textContent = appState.user
          ? `${appState.user.name} (${appState.user.role})`
          : st.auth_mode === "enforced"
          ? "Sign In"
          : "Access";
      }
      const modeText =
        st.auth_mode === "enforced"
          ? "Authentication enforced (Bearer token + RBAC active)"
          : "Open preview mode — claim an Admin password before sharing or deploying.";
      const p = el("div", "cell-primary", modeText);
      secBody.appendChild(p);
      secBody.appendChild(
        el(
          "div",
          "cell-sub",
          appState.user
            ? `Signed in as ${appState.user.email} · Org: ${appState.user.org_id}`
            : `${st.user_count || 0} active user account(s). Password hashes use salted scrypt; sessions stay in memory only.`
        )
      );
      secBody.lastChild.style.whiteSpace = "normal";
      secBody.lastChild.style.maxWidth = "80ch";
    }
  }

  function openExpenseDrawer(expId) {
    const exp = appState.data.expenses.find((e) => e.id === expId);
    if (!exp) return;
    document.getElementById("exp-drawer-title").textContent = exp.description;
    document.getElementById("exp-drawer-subtitle").textContent = `${exp.id} · ${exp.expense_date}`;
    const body = document.getElementById("exp-drawer-body");
    body.textContent = "";

    const mk = (lbl, val, type = "text") => {
      const w = el("div"); w.appendChild(el("label", "field-label", lbl));
      const inp = el("input", `field-input ${type === "number" || type === "date" ? "mono" : ""}`);
      inp.type = type; if (type === "number") inp.step = "0.01"; inp.style.width = "100%"; inp.value = val ?? "";
      w.appendChild(inp); return { w, inp };
    };
    const dF = mk("Description", exp.description);
    const mF = mk("Merchant Hint", exp.merchant_hint);
    const aF = mk("Amount", exp.amount.amount, "number");
    const dtF = mk("Expense Date", exp.expense_date, "date");
    const cF = mk("Category", exp.category);
    const rF = mk("Transaction Ref", exp.transaction_ref);

    const row1 = el("div", "form-row"); row1.appendChild(aF.w); row1.appendChild(dtF.w);
    const row2 = el("div", "form-row"); row2.appendChild(cF.w); row2.appendChild(rF.w);

    const prjWrap = el("div"); prjWrap.appendChild(el("label", "field-label", "Project"));
    const prjSel = el("select", "field-select"); prjSel.style.width = "100%";
    prjSel.appendChild(el("option", "", "Unassigned")).value = "";
    for (const p of appState.data.projects) {
      const o = el("option", "", `${p.code} — ${p.name}`); o.value = p.id; prjSel.appendChild(o);
    }
    prjSel.value = exp.project_id || ""; prjWrap.appendChild(prjSel);

    const apWrap = el("div"); apWrap.appendChild(el("label", "field-label", "Approval Status"));
    const apSel = el("select", "field-select"); apSel.style.width = "100%";
    for (const v of ["pending", "approved", "rejected", "auto_approved"]) {
      const o = el("option", "", v); o.value = v; apSel.appendChild(o);
    }
    apSel.value = exp.approval_status || "pending"; apWrap.appendChild(apSel);

    const rbWrap = el("div"); rbWrap.appendChild(el("label", "field-label", "Reimbursement Status"));
    const rbSel = el("select", "field-select"); rbSel.style.width = "100%";
    for (const v of ["none", "pending", "reimbursed"]) {
      const o = el("option", "", v); o.value = v; rbSel.appendChild(o);
    }
    rbSel.value = exp.reimbursement_status || "none"; rbWrap.appendChild(rbSel);

    const row3 = el("div", "form-row"); row3.appendChild(apWrap); row3.appendChild(rbWrap);

    const recLabel = el("label", ""); recLabel.style.cssText = "display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer";
    const recChk = document.createElement("input"); recChk.type = "checkbox"; recChk.checked = Boolean(exp.is_recurring);
    recLabel.appendChild(recChk); recLabel.appendChild(el("span", "", "Recurring expense"));

    body.appendChild(dF.w); body.appendChild(mF.w); body.appendChild(row1); body.appendChild(row2);
    body.appendChild(prjWrap); body.appendChild(row3); body.appendChild(recLabel);

    const cov = (appState.data.expense_coverage || {})[exp.id];
    if (cov) {
      body.appendChild(
        el("div", "canonical-box", `Coverage: ${cov.coverage_state.toUpperCase()} · ${cov.linked_receipt_count} receipt(s) · Linked ${formatMoney(cov.linked_total, exp.amount.currency)} vs Expected ${formatMoney(cov.expected_amount, exp.amount.currency)}`)
      );
    }

    const footer = document.getElementById("exp-drawer-footer");
    footer.textContent = "";
    const cancelBtn = el("button", "btn btn-quiet", "Cancel");
    cancelBtn.addEventListener("click", closeAllOverlays);
    const saveBtn = el("button", "btn", "Save Expense");
    saveBtn.addEventListener("click", async () => {
      try {
        const res = await api(`/api/expenses/${encodeURIComponent(exp.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            description: dF.inp.value.trim(),
            merchant_hint: mF.inp.value.trim() || null,
            amount: Number(aF.inp.value),
            expense_date: dtF.inp.value,
            category: cF.inp.value.trim() || "General",
            transaction_ref: rF.inp.value.trim() || null,
            project_id: prjSel.value || null,
            approval_status: apSel.value,
            reimbursement_status: rbSel.value,
            is_recurring: recChk.checked,
          }),
        });
        appState.data = res.state;
        renderAll(); closeAllOverlays();
        showNotice(`Updated expense ${exp.id}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });
    footer.appendChild(cancelBtn); footer.appendChild(saveBtn);

    document.getElementById("expense-drawer").classList.add("open");
    document.getElementById("drawer-backdrop").classList.add("open");
  }

  async function refreshAuthStatus() {
    try {
      const me = await fetch("/api/auth/me", {
        headers: appState.authToken ? { Authorization: `Bearer ${appState.authToken}` } : {},
      }).then((r) => r.json());
      appState.authStatus = {
        auth_mode: me.auth_mode,
        setup_available: me.setup_available,
        env_passcode_active: me.env_passcode_active,
        user_count: me.user_count,
      };
      appState.user = me.user || null;
    } catch {}
  }

  async function openAuthModal() {
    await refreshAuthStatus();
    const modal = document.getElementById("auth-modal");
    const body = document.getElementById("auth-modal-body");
    const title = document.getElementById("auth-modal-title");
    body.textContent = "";

    const st = appState.authStatus;
    if (appState.user) {
      title.textContent = "Account & Team Access";
      body.appendChild(el("div", "cell-primary", `${appState.user.name} (${appState.user.role})`));
      body.appendChild(el("div", "cell-sub mono", `${appState.user.email} · Org: ${appState.user.org_id}`));

      if (appState.user.role === "admin") {
        const usersWrap = el("div"); usersWrap.style.cssText = "border-top:1px solid var(--border);padding-top:10px;display:grid;gap:8px";
        usersWrap.appendChild(el("div", "field-label", "Add Team Member"));
        const form = document.createElement("form"); form.style.cssText = "display:grid;gap:8px";
        const r1 = el("div", "form-row");
        const uName = el("input", "field-input"); uName.placeholder = "Full name"; uName.required = true;
        const uEmail = el("input", "field-input"); uEmail.type = "email"; uEmail.placeholder = "Email"; uEmail.required = true;
        r1.appendChild(uName); r1.appendChild(uEmail);
        const r2 = el("div", "form-row");
        const uPass = el("input", "field-input"); uPass.type = "password"; uPass.placeholder = "Password (min 8 chars)"; uPass.minLength = 8; uPass.required = true;
        const uRole = el("select", "field-select");
        for (const r of ["finance_reviewer", "employee", "admin"]) {
          const o = el("option", "", r); o.value = r; uRole.appendChild(o);
        }
        r2.appendChild(uPass); r2.appendChild(uRole);
        const addBtn = el("button", "btn btn-secondary", "Create User"); addBtn.type = "submit";
        form.appendChild(r1); form.appendChild(r2); form.appendChild(addBtn);
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            await api("/api/users", {
              method: "POST",
              body: JSON.stringify({ name: uName.value, email: uEmail.value, password: uPass.value, role: uRole.value }),
            });
            showNotice("Team member created.", "success");
            openAuthModal();
          } catch (err) { showNotice(err.message, "error"); }
        });
        usersWrap.appendChild(form);
        try {
          const listRes = await api("/api/users");
          const listBox = el("div"); listBox.style.cssText = "max-height:130px;overflow-y:auto";
          for (const u of listRes.users.filter((x) => x.active)) {
            const row = el("div", ""); row.style.cssText = "display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px solid var(--border)";
            row.appendChild(el("span", "", `${u.name} · ${u.email}`));
            row.appendChild(el("span", "mono text-gold", u.role));
            listBox.appendChild(row);
          }
          usersWrap.appendChild(listBox);
        } catch {}
        body.appendChild(usersWrap);
      }

      const outBtn = el("button", "btn btn-danger", "Sign Out");
      outBtn.addEventListener("click", async () => {
        appState.authToken = null;
        appState.user = null;
        await refreshAuthStatus();
        closeAllOverlays();
        renderAutomationAndIntegrations();
        showNotice("Signed out.", "info");
      });
      body.appendChild(outBtn);
    } else if (st.setup_available) {
      title.textContent = "Claim Admin Account (First-Run Setup)";
      body.appendChild(el("div", "cell-sub", "Set an Admin email and password to enforce RBAC authentication across the workspace. Once claimed, this setup form locks permanently."));
      body.lastChild.style.whiteSpace = "normal";
      const form = document.createElement("form"); form.style.cssText = "display:grid;gap:10px";
      const nameI = el("input", "field-input"); nameI.placeholder = "Admin name"; nameI.required = true;
      const emailI = el("input", "field-input"); emailI.type = "email"; emailI.placeholder = "admin@company.com"; emailI.required = true;
      const passI = el("input", "field-input"); passI.type = "password"; passI.placeholder = "Password (min 8 characters)"; passI.minLength = 8; passI.required = true;
      const sub = el("button", "btn", "Claim Admin & Enable Auth"); sub.type = "submit";
      form.appendChild(nameI); form.appendChild(emailI); form.appendChild(passI); form.appendChild(sub);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/auth/setup", {
            method: "POST",
            body: JSON.stringify({ name: nameI.value, email: emailI.value, password: passI.value }),
          });
          appState.authToken = res.token;
          appState.user = res.user;
          await refreshAuthStatus();
          closeAllOverlays();
          renderAll();
          showNotice("Admin claimed. Authentication and RBAC are now enforced.", "success");
        } catch (err) { showNotice(err.message, "error"); }
      });
      body.appendChild(form);
    } else {
      title.textContent = "Sign In to ReceiptFlow Infinity";
      body.appendChild(el("div", "cell-sub", st.env_passcode_active ? "Enter your email and the configured ADMIN_PASSCODE (or team credentials)." : "Sign in with your workspace email and password."));
      const form = document.createElement("form"); form.style.cssText = "display:grid;gap:10px";
      const emailI = el("input", "field-input"); emailI.type = "email"; emailI.placeholder = "Email address";
      const passI = el("input", "field-input"); passI.type = "password"; passI.placeholder = "Password / passcode"; passI.required = true;
      const sub = el("button", "btn", "Sign In"); sub.type = "submit";
      form.appendChild(emailI); form.appendChild(passI); form.appendChild(sub);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({ email: emailI.value, password: passI.value }),
          });
          appState.authToken = res.token;
          appState.user = res.user;
          await refreshAuthStatus();
          closeAllOverlays();
          appState.data = await api("/api/state");
          renderAll();
          showNotice(`Signed in as ${res.user.name}.`, "success");
        } catch (err) { showNotice(err.message, "error"); }
      });
      body.appendChild(form);
    }

    modal.classList.remove("hidden");
    document.getElementById("drawer-backdrop").classList.add("open");
  }

  // 7. REPORTS & AUDIT
  function renderReportsAndAudit() {
    const { minScore, amountTolerance, weights, projects, run_history, audit_logs } = appState.data;
    const tolVal = typeof amountTolerance === "number" ? amountTolerance : 0.05;
    document.getElementById("rule-min-score").value = String(minScore);
    document.getElementById("rule-min-score-val").textContent = `${Math.round(minScore * 100)}%`;
    document.getElementById("rule-tolerance").value = String(tolVal);
    document.getElementById("rule-tolerance-val").textContent = `$${tolVal.toFixed(2)}`;
    document.getElementById("rule-w-amount").value = String(weights.amount);
    document.getElementById("rule-w-amount-val").textContent = Number(weights.amount).toFixed(2);
    document.getElementById("rule-w-date").value = String(weights.date);
    document.getElementById("rule-w-date-val").textContent = Number(weights.date).toFixed(2);
    document.getElementById("rule-w-merchant").value = String(weights.merchant);
    document.getElementById("rule-w-merchant-val").textContent = Number(weights.merchant).toFixed(2);
    document.getElementById("rule-w-project").value = String(weights.project);
    document.getElementById("rule-w-project-val").textContent = Number(weights.project).toFixed(2);

    const projSel = document.getElementById("export-project");
    if (projSel) {
      const prev = projSel.value;
      projSel.textContent = "";
      const allOpt = document.createElement("option");
      allOpt.value = "";
      allOpt.textContent = "All Projects";
      projSel.appendChild(allOpt);
      for (const p of projects || []) {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.code || p.id} — ${p.name}`;
        projSel.appendChild(opt);
      }
      if (prev && [...projSel.options].some((o) => o.value === prev)) projSel.value = prev;
    }

    const rBody = document.getElementById("runs-tbody");
    rBody.textContent = "";
    for (const run of run_history) {
      const tr = document.createElement("tr");
      tr.appendChild(el("td", "mono text-gold", run.run_id.slice(0, 8)));
      tr.appendChild(el("td", "mono text-muted", shortTime(run.finished_at)));
      tr.appendChild(el("td", "num", String(run.receipts_processed)));
      tr.appendChild(el("td", "num text-ok", String(run.matched)));
      tr.appendChild(el("td", "num text-warn", String(run.partial)));
      tr.appendChild(el("td", "num", String(run.duplicates)));
      rBody.appendChild(tr);
    }

    const aList = document.getElementById("audit-logs-list");
    aList.textContent = "";
    for (const log of audit_logs.slice(0, 40)) {
      const row = el("div", "list-row");
      const left = el("div");
      left.appendChild(el("div", "cell-primary", log.summary));
      left.appendChild(el("div", "cell-sub mono", `${log.action} · ${log.actor} · ${shortTime(log.timestamp)}`));
      row.appendChild(left);
      aList.appendChild(row);
    }
  }

  function renderNotificationsDrawer() {
    const body = document.getElementById("notif-body");
    body.textContent = "";
    if (!appState.data.notifications.length) {
      body.appendChild(el("div", "empty-state", "No notifications."));
      return;
    }
    for (const n of appState.data.notifications) {
      const row = el("div", "list-row");
      if (!n.read) row.style.background = "var(--gold-soft)";
      const left = el("div");
      left.appendChild(el("div", "cell-primary", n.title));
      left.appendChild(el("div", "cell-sub", n.message));
      left.lastChild.style.whiteSpace = "normal";
      left.appendChild(el("div", "cell-sub mono", shortTime(n.created_at)));
      row.appendChild(left);
      body.appendChild(row);
    }
  }

  // Receipt Drawer
  function openReceiptDrawer(id) {
    const r = appState.data.receipts.find((item) => item.id === id);
    if (!r) return;
    appState.selectedReceiptId = id;
    renderLedgerTable();

    document.getElementById("drawer-title").textContent = r.merchant || r.original_filename || "Receipt";
    document.getElementById("drawer-subtitle").textContent = `${CHANNEL_LABELS[r.source_channel] || r.source_channel} · ${r.extraction_method} · lang:${r.language} · ${r.page_count}p`;

    const body = document.getElementById("drawer-body");
    body.textContent = "";

    if (r.duplicate_of) {
      body.appendChild(el("div", "notice error", "Potential duplicate of an earlier document with matching merchant, date, and amount."));
    }
    if (r.image_preview_url) {
      const img = document.createElement("img");
      img.className = "preview-img"; img.src = r.image_preview_url; img.alt = r.original_filename || "Receipt";
      img.referrerPolicy = "no-referrer";
      body.appendChild(img);
    }

    // Canonical path
    const canonSec = el("div");
    const cHd = el("div", ""); cHd.style.cssText = "display:flex;justify-content:space-between;align-items:center";
    cHd.appendChild(el("h3", "drawer-section-title", "Canonical Ledger Path"));
    const copyBtn = el("button", "btn btn-quiet", "Copy path");
    const fullPath = `${r.ledger_folder}/${r.canonical_filename}`;
    copyBtn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(fullPath); copyBtn.textContent = "Copied"; setTimeout(() => { copyBtn.textContent = "Copy path"; }, 1400); } catch {}
    });
    cHd.appendChild(copyBtn);
    canonSec.appendChild(cHd);
    canonSec.appendChild(el("div", "canonical-box", fullPath));
    canonSec.appendChild(el("div", "cell-sub", `Quality: ${r.document_quality_score}/100${r.document_quality_notes?.length ? " · " + r.document_quality_notes.join("; ") : ""}`));
    body.appendChild(canonSec);

    // Signal breakdown
    const sigSec = el("div");
    sigSec.appendChild(el("h3", "drawer-section-title", `Match Score Breakdown (${Math.round(r.match_score * 100)}%)`));
    if (r.score_breakdown) {
      const b = r.score_breakdown;
      for (const [lbl, val, wt] of [
        ["Amount", b.amount, b.weights.amount],
        ["Date", b.date, b.weights.date],
        ["Merchant", b.merchant, b.weights.merchant],
        ["Project", b.project, b.weights.project],
      ]) {
        const sr = el("div", "signal-row");
        sr.appendChild(el("span", "text-muted", `${lbl} (${Math.round(wt * 100)}%)`));
        const tr = el("div", "bar-track");
        const fl = el("div", `bar-fill ${val >= 0.85 ? "ok" : ""}`); fl.style.width = `${Math.round(val * 100)}%`;
        tr.appendChild(fl); sr.appendChild(tr);
        sr.appendChild(el("span", "num", `${Math.round(val * 100)}%`));
        sigSec.appendChild(sr);
      }
    }
    if (r.match_reasons?.length) sigSec.appendChild(el("div", "text-muted", `Signals: ${r.match_reasons.join(" · ")}`));
    body.appendChild(sigSec);

    // Edit form
    const edit = el("div"); edit.style.cssText = "display:grid;gap:11px";
    const mkInput = (label, value, type = "text") => {
      const w = el("div"); w.appendChild(el("label", "field-label", label));
      const inp = el("input", `field-input ${type === "number" || type === "date" ? "mono" : ""}`);
      inp.type = type; if (type === "number") inp.step = "0.01"; inp.style.width = "100%"; inp.value = value ?? "";
      w.appendChild(inp); return { w, inp };
    };
    const mF = mkInput("Merchant", r.merchant);
    const dF = mkInput("Date", r.transaction_date, "date");
    const r1 = el("div", "form-row"); r1.appendChild(mF.w); r1.appendChild(dF.w); edit.appendChild(r1);
    const tF = mkInput("Total", r.total?.amount, "number");
    const txF = mkInput("Tax", r.tax?.amount, "number");
    const r2 = el("div", "form-row"); r2.appendChild(tF.w); r2.appendChild(txF.w); edit.appendChild(r2);
    const refF = mkInput("Transaction Ref", r.transaction_ref);
    const catF = mkInput("Category", r.category);
    const r3 = el("div", "form-row"); r3.appendChild(refF.w); r3.appendChild(catF.w); edit.appendChild(r3);

    const expWrap = el("div"); expWrap.appendChild(el("label", "field-label", "Matched Expense"));
    const expSel = el("select", "field-select"); expSel.style.width = "100%";
    expSel.appendChild(el("option", "", "Unassigned")).value = "";
    for (const e of appState.data.expenses) {
      const o = el("option", "", `${e.description} (${formatMoney(e.amount.amount, e.amount.currency)})`); o.value = e.id;
      expSel.appendChild(o);
    }
    expSel.value = r.matched_expense_id || "";
    expWrap.appendChild(expSel); edit.appendChild(expWrap);

    const rawWrap = el("div"); rawWrap.appendChild(el("label", "field-label", "Raw / OCR Text"));
    const rawTa = el("textarea", "field-textarea"); rawTa.style.minHeight = "110px"; rawTa.value = r.raw_text || "";
    rawWrap.appendChild(rawTa);
    const rawBtns = el("div", ""); rawBtns.style.cssText = "display:flex;gap:8px;margin-top:8px";
    const reparseBtn = el("button", "btn btn-secondary", "Re-extract from Text");
    reparseBtn.addEventListener("click", async () => {
      try {
        const res = await api(`/api/receipts/${encodeURIComponent(r.id)}`, {
          method: "PATCH", body: JSON.stringify({ raw_text: rawTa.value, reparse_from_text: true }),
        });
        appState.data = res.state; renderAll(); openReceiptDrawer(r.id);
        showNotice("Re-extracted fields and updated version history.", "success");
      } catch (err) { showNotice(err.message, "error"); }
    });
    rawBtns.appendChild(reparseBtn);

    const aiBtn = el("button", "btn btn-secondary", "AI Extract");
    aiBtn.addEventListener("click", async () => {
      aiBtn.disabled = true; aiBtn.textContent = "Extracting…";
      try {
        const res = await api("/api/ai/extract", {
          method: "POST",
          body: JSON.stringify({ filename: r.original_filename || "receipt.txt", rawText: rawTa.value }),
        });
        const ex = res.extracted;
        const patched = await api(`/api/receipts/${encodeURIComponent(r.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            merchant: ex.merchant,
            transaction_date: ex.transaction_date,
            total_amount: ex.total,
            subtotal_amount: ex.subtotal,
            tax_amount: ex.tax,
            currency: ex.currency,
            payment_method: ex.payment_method,
            transaction_ref: ex.transaction_ref,
            category: ex.category_suggestion,
            raw_text: ex.raw_transcription || rawTa.value,
          }),
        });
        appState.data = patched.state; renderAll(); openReceiptDrawer(r.id);
        showNotice("AI extraction applied to receipt.", "success");
      } catch (err) {
        showNotice(err.message, "error");
      } finally { aiBtn.disabled = false; aiBtn.textContent = "AI Extract"; }
    });
    rawBtns.appendChild(aiBtn);
    rawWrap.appendChild(rawBtns);
    edit.appendChild(rawWrap);
    body.appendChild(edit);

    // Version history
    if (r.version_history?.length) {
      const vSec = el("div");
      vSec.appendChild(el("h3", "drawer-section-title", "Document Version History"));
      for (const v of [...r.version_history].reverse()) {
        vSec.appendChild(el("div", "cell-sub mono", `v${v.version} · ${shortTime(v.timestamp)} · ${v.actor} — ${v.reason}`));
      }
      body.appendChild(vSec);
    }

    if (!r.matched_expense_id && r.total) {
      const ceBtn = el("button", "btn btn-secondary", "Create Expense from Receipt");
      ceBtn.addEventListener("click", async () => {
        try {
          const res = await api(`/api/receipts/${encodeURIComponent(r.id)}/create-expense`, {
            method: "POST", body: JSON.stringify({ project_id: appState.data.projects[0]?.id || null }),
          });
          appState.data = res.state; renderAll(); openReceiptDrawer(r.id);
          showNotice(`Created and linked expense ${res.expense.id}.`, "success");
        } catch (err) { showNotice(err.message, "error"); }
      });
      body.appendChild(ceBtn);
    }

    // Footer
    const footer = document.getElementById("drawer-footer");
    footer.textContent = "";
    const left = el("div", ""); left.style.cssText = "display:flex;gap:6px";
    const delBtn = el("button", "btn btn-danger", "Delete");
    delBtn.addEventListener("click", async () => {
      appState.data = await api(`/api/receipts/${encodeURIComponent(r.id)}`, { method: "DELETE" });
      closeAllOverlays(); renderAll(); showNotice("Receipt removed.", "success");
    });
    const rejBtn = el("button", "btn btn-secondary", "Reject");
    rejBtn.addEventListener("click", async () => {
      const res = await api(`/api/receipts/${encodeURIComponent(r.id)}`, { method: "PATCH", body: JSON.stringify({ status: "rejected" }) });
      appState.data = res.state; renderAll(); openReceiptDrawer(r.id);
    });
    left.appendChild(delBtn); left.appendChild(rejBtn);

    const right = el("div", ""); right.style.cssText = "display:flex;gap:6px";
    const saveBtn = el("button", "btn btn-secondary", "Save");
    saveBtn.addEventListener("click", async () => {
      const res = await api(`/api/receipts/${encodeURIComponent(r.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          merchant: mF.inp.value.trim() || null,
          transaction_date: dF.inp.value || null,
          total_amount: tF.inp.value === "" ? null : tF.inp.value,
          tax_amount: txF.inp.value === "" ? null : txF.inp.value,
          transaction_ref: refF.inp.value.trim() || null,
          category: catF.inp.value.trim() || null,
          matched_expense_id: expSel.value || null,
        }),
      });
      appState.data = res.state; renderAll(); openReceiptDrawer(r.id);
      showNotice("Saved receipt updates.", "success");
    });
    const verifyBtn = el("button", "btn", "Verify");
    verifyBtn.addEventListener("click", async () => {
      const res = await api(`/api/receipts/${encodeURIComponent(r.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          merchant: mF.inp.value.trim() || null,
          transaction_date: dF.inp.value || null,
          total_amount: tF.inp.value === "" ? null : tF.inp.value,
          tax_amount: txF.inp.value === "" ? null : txF.inp.value,
          matched_expense_id: expSel.value || null,
          status: "verified",
        }),
      });
      appState.data = res.state; renderAll(); closeAllOverlays();
      showNotice(`Verified ${res.receipt.canonical_filename}.`, "success");
    });
    right.appendChild(saveBtn); right.appendChild(verifyBtn);
    footer.appendChild(left); footer.appendChild(right);

    document.getElementById("receipt-drawer").classList.add("open");
    document.getElementById("drawer-backdrop").classList.add("open");
  }

  // Command Palette
  function openCommandPalette() {
    document.getElementById("cmd-modal").classList.remove("hidden");
    document.getElementById("drawer-backdrop").classList.add("open");
    const inp = document.getElementById("cmd-input");
    inp.value = "";
    renderCommandList("");
    setTimeout(() => inp.focus(), 10);
  }

  function renderCommandList(query) {
    const list = document.getElementById("cmd-list");
    list.textContent = "";
    const q = query.trim().toLowerCase();
    const commands = [
      ...Object.entries(VIEW_TITLES).map(([k, title]) => ({
        label: `Go to ${title}`, hint: "Navigation", run: () => { closeAllOverlays(); setView(k); },
      })),
      { label: "Run Reconciliation Batch", hint: "Action", run: async () => { closeAllOverlays(); appState.data = await api("/api/reconcile", { method: "POST", body: "{}" }); renderAll(); showNotice("Reconciliation complete.", "success"); } },
      { label: "Toggle Light / Dark Theme", hint: "Preference", run: () => { closeAllOverlays(); toggleTheme(); } },
      { label: "Export Excel Workbook (.xlsx)", hint: "Export", run: () => { closeAllOverlays(); downloadWithAuth("/api/export/xlsx", "receiptflow_infinity_report.xlsx"); } },
      { label: "Export Executive Report (.pdf)", hint: "Export", run: () => { closeAllOverlays(); downloadWithAuth("/api/export/pdf", "receiptflow_executive_statement.pdf"); } },
      { label: "Export Audit CSV", hint: "Export", run: () => { closeAllOverlays(); downloadWithAuth("/api/export/csv", "receiptflow_audit_ledger.csv"); } },
      { label: "Manage Access & RBAC", hint: "Security", run: () => { closeAllOverlays(); openAuthModal(); } },
      ...(appState.data?.receipts || []).slice(0, 8).map((r) => ({
        label: `Receipt: ${r.merchant || r.original_filename}`, hint: r.total ? formatMoney(r.total.amount, r.currency) : "",
        run: () => { closeAllOverlays(); setView("ledger"); openReceiptDrawer(r.id); },
      })),
    ];
    for (const c of commands.filter((cmd) => !q || cmd.label.toLowerCase().includes(q))) {
      const btn = el("button", "cmd-item");
      btn.appendChild(el("span", "", c.label));
      btn.appendChild(el("span", "mono text-muted", c.hint));
      btn.addEventListener("click", c.run);
      list.appendChild(btn);
    }
  }

  // Staging helpers
  function renderStagedFiles() {
    const container = document.getElementById("staged-container");
    const list = document.getElementById("staged-list");
    const clearBtn = document.getElementById("btn-clear-staged");
    list.textContent = "";
    document.getElementById("nav-count-staged").textContent = appState.stagedFiles.length ? String(appState.stagedFiles.length) : "";
    if (!appState.stagedFiles.length) {
      container.classList.add("hidden"); clearBtn.classList.add("hidden"); return;
    }
    container.classList.remove("hidden"); clearBtn.classList.remove("hidden");
    appState.stagedFiles.forEach((f, idx) => {
      const row = el("div", "list-row");
      row.appendChild(el("span", "mono", `${f.name} (${(f.size / 1024).toFixed(1)} KB)`));
      const rm = el("button", "btn btn-quiet", "Remove");
      rm.addEventListener("click", () => { appState.stagedFiles.splice(idx, 1); renderStagedFiles(); });
      row.appendChild(rm); list.appendChild(row);
    });
  }

  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => setView(b.getAttribute("data-view"))));
    document.querySelectorAll("[data-fin-tab]").forEach((b) => b.addEventListener("click", () => setFinTab(b.getAttribute("data-fin-tab"))));
    document.getElementById("mobile-menu-btn").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));
    document.getElementById("header-intake-btn").addEventListener("click", () => setView("intake"));
    document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);
    document.getElementById("btn-light-realm")?.addEventListener("click", () => {
      toggleTheme();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    const scrollBar = document.getElementById("cd-scroll-progress");
    if (scrollBar) {
      const updateScrollProgress = () => {
        const doc = document.documentElement;
        const max = Math.max(1, doc.scrollHeight - doc.clientHeight);
        const pct = Math.min(100, Math.max(0, (doc.scrollTop / max) * 100));
        scrollBar.style.width = `${pct.toFixed(2)}%`;
      };
      window.addEventListener("scroll", updateScrollProgress, { passive: true });
      updateScrollProgress();
    }
    document.getElementById("btn-cmd-palette").addEventListener("click", openCommandPalette);
    document.getElementById("cmd-input").addEventListener("input", (e) => renderCommandList(e.target.value));
    document.getElementById("dash-view-anomalies").addEventListener("click", () => setView("anomalies"));

    document.getElementById("btn-notifications").addEventListener("click", () => {
      document.getElementById("notif-drawer").classList.add("open");
      document.getElementById("drawer-backdrop").classList.add("open");
    });
    document.getElementById("notif-close").addEventListener("click", closeAllOverlays);
    document.getElementById("drawer-close").addEventListener("click", closeAllOverlays);
    document.getElementById("exp-drawer-close").addEventListener("click", closeAllOverlays);
    document.getElementById("auth-modal-close").addEventListener("click", closeAllOverlays);
    document.getElementById("drawer-backdrop").addEventListener("click", closeAllOverlays);
    document.getElementById("btn-access").addEventListener("click", openAuthModal);
    document.getElementById("btn-open-access-panel").addEventListener("click", openAuthModal);
    document.getElementById("btn-test-slack").addEventListener("click", async () => {
      try {
        const res = await api("/api/integrations/test-slack", { method: "POST" });
        showNotice(res.delivered ? "Slack/Teams webhook alert delivered." : `Webhook returned HTTP ${res.status}.`, res.delivered ? "success" : "error");
      } catch (err) { showNotice(err.message, "error"); }
    });
    document.getElementById("btn-download-xlsx").addEventListener("click", () => downloadWithAuth("/api/export/xlsx", "receiptflow_infinity_report.xlsx"));
    document.getElementById("btn-download-pdf").addEventListener("click", () => downloadWithAuth("/api/export/pdf", "receiptflow_executive_statement.pdf"));
    document.getElementById("btn-open-report-html").addEventListener("click", () => downloadWithAuth("/api/export/report-html", "receiptflow_statement.html", true));
    document.querySelectorAll("[data-export-url]").forEach((btn) => {
      btn.addEventListener("click", () => downloadWithAuth(btn.getAttribute("data-export-url"), btn.getAttribute("data-export-name")));
    });
    document.getElementById("btn-download-backup").addEventListener("click", () => downloadWithAuth("/api/export/backup", `receiptflow_backup_${new Date().toISOString().slice(0, 10)}.json`));
    document.getElementById("btn-trigger-restore").addEventListener("click", () => document.getElementById("input-restore-file").click());
    document.getElementById("input-restore-file").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        appState.data = await api("/api/backup/restore", { method: "POST", body: JSON.stringify(parsed) });
        renderAll();
        showNotice(`Restored backup from ${f.name}.`, "success");
      } catch (err) { showNotice(`Restore failed: ${err.message}`, "error"); }
    });
    document.getElementById("btn-read-all").addEventListener("click", async () => {
      appState.data = await api("/api/notifications/read-all", { method: "POST" });
      renderAll();
    });

    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); openCommandPalette();
      } else if (e.key === "Escape") closeAllOverlays();
    });

    document.querySelectorAll("[data-status-filter]").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll("[data-status-filter]").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        appState.statusFilter = tab.getAttribute("data-status-filter");
        renderLedgerTable();
      });
    });
    document.querySelectorAll("[data-anm-filter]").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll("[data-anm-filter]").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        appState.anomalyFilter = tab.getAttribute("data-anm-filter");
        renderAnomalies();
      });
    });
    document.getElementById("filter-channel").addEventListener("change", (e) => { appState.channelFilter = e.target.value; renderLedgerTable(); });
    document.getElementById("search-ledger").addEventListener("input", (e) => { appState.searchQuery = e.target.value; renderLedgerTable(); });

    const runRec = async () => {
      appState.data = await api("/api/reconcile", { method: "POST", body: "{}" });
      renderAll(); showNotice("Reconciliation completed.", "success");
    };
    document.getElementById("btn-rerun-reconcile").addEventListener("click", runRec);
    document.getElementById("dash-reconcile-btn").addEventListener("click", runRec);

    // Intake dropzone
    const dz = document.getElementById("dropzone");
    const fi = document.getElementById("file-input");
    document.getElementById("btn-browse-files").addEventListener("click", (e) => { e.stopPropagation(); fi.click(); });
    dz.addEventListener("click", () => fi.click());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault(); dz.classList.remove("dragover");
      for (const f of Array.from(e.dataTransfer.files || [])) if (appState.stagedFiles.length < 25) appState.stagedFiles.push(f);
      renderStagedFiles();
    });
    fi.addEventListener("change", (e) => {
      for (const f of Array.from(e.target.files || [])) if (appState.stagedFiles.length < 25) appState.stagedFiles.push(f);
      fi.value = ""; renderStagedFiles();
    });
    document.getElementById("btn-clear-staged").addEventListener("click", () => { appState.stagedFiles = []; renderStagedFiles(); });

    document.getElementById("btn-ingest-files").addEventListener("click", async () => {
      const btn = document.getElementById("btn-ingest-files");
      const useAi = document.getElementById("intake-use-ai").checked;
      btn.disabled = true; btn.textContent = "Processing…";
      try {
        const items = [];
        for (const f of appState.stagedFiles) {
          const isText = /\.(txt|csv|eml)$/i.test(f.name) || f.type.startsWith("text/");
          if (isText) {
            const rawText = await f.text();
            items.push({ filename: f.name, rawText });
          } else {
            const dataUrl = await readDataUrl(f);
            const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
            const item = { filename: f.name, fileBase64: base64, mimeType: f.type, imagePreviewUrl: f.type.startsWith("image/") ? dataUrl : null };
            if (useAi && appState.data.ai_enabled) {
              try {
                const aiRes = await api("/api/ai/extract", {
                  method: "POST",
                  body: JSON.stringify({ filename: f.name, fileBase64: base64, mimeType: f.type || "application/pdf" }),
                });
                item.aiData = aiRes.extracted;
              } catch (err) {
                showNotice(`AI extraction skipped for ${f.name}: ${err.message}`, "error");
              }
            }
            items.push(item);
          }
        }
        const res = await api("/api/ingest", { method: "POST", body: JSON.stringify({ items }) });
        appState.data = res.state; appState.stagedFiles = [];
        renderStagedFiles(); renderAll(); setView("ledger");
        showNotice(`Normalized and reconciled ${res.added.length} receipt(s).`, "success");
      } catch (err) {
        showNotice(err.message, "error");
      } finally { btn.disabled = false; btn.textContent = "Normalize & Match Batch"; }
    });

    document.getElementById("intake-sample-select").addEventListener("change", (e) => {
      const s = appState.samples.find((x) => x.filename === e.target.value);
      if (s) {
        document.getElementById("paste-filename").value = s.filename;
        document.getElementById("paste-text").value = s.rawText;
      }
    });
    document.getElementById("btn-ingest-paste").addEventListener("click", async () => {
      const rawText = document.getElementById("paste-text").value;
      if (!rawText.trim()) { showNotice("Paste receipt text first.", "error"); return; }
      try {
        const res = await api("/api/ingest", {
          method: "POST",
          body: JSON.stringify({ items: [{ filename: document.getElementById("paste-filename").value.trim() || "receipt.txt", rawText, channel: document.getElementById("paste-channel").value || undefined }] }),
        });
        appState.data = res.state; document.getElementById("paste-text").value = "";
        renderAll(); setView("ledger"); showNotice(`Ingested ${res.added[0].canonical_filename}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });

    // Forms: Expense, Project, Department, Budget
    const togglePanel = (btnId, panelId, onOpen) => {
      document.getElementById(btnId).addEventListener("click", () => {
        const p = document.getElementById(panelId); p.classList.toggle("hidden");
        if (!p.classList.contains("hidden") && onOpen) onOpen();
      });
    };
    togglePanel("btn-toggle-expense-form", "expense-form-panel", () => { document.getElementById("exp-date").value = new Date().toISOString().slice(0, 10); });
    document.getElementById("btn-cancel-expense").addEventListener("click", () => document.getElementById("expense-form-panel").classList.add("hidden"));
    togglePanel("btn-toggle-project-form", "project-form-panel");
    togglePanel("btn-toggle-dept-form", "dept-form-panel");
    togglePanel("btn-toggle-budget-form", "budget-form-panel", () => { document.getElementById("bgt-period").value = new Date().toISOString().slice(0, 7); });

    document.getElementById("form-new-expense").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/expenses", {
          method: "POST",
          body: JSON.stringify({
            description: document.getElementById("exp-desc").value,
            merchant_hint: document.getElementById("exp-merchant").value,
            amount: document.getElementById("exp-amount").value,
            currency: document.getElementById("exp-currency").value,
            expense_date: document.getElementById("exp-date").value,
            project_id: document.getElementById("exp-project").value || null,
            category: document.getElementById("exp-category").value,
            transaction_ref: document.getElementById("exp-ref").value || null,
          }),
        });
        appState.data = res.state; e.target.reset();
        document.getElementById("expense-form-panel").classList.add("hidden");
        renderAll(); showNotice(`Added expense ${res.expense.id}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });

    document.getElementById("form-new-project").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/projects", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("prj-name").value,
            code: document.getElementById("prj-code").value,
            budget: document.getElementById("prj-budget").value,
            department_id: document.getElementById("prj-dept").value || null,
          }),
        });
        appState.data = res.state; e.target.reset();
        document.getElementById("project-form-panel").classList.add("hidden");
        renderAll(); showNotice(`Created project ${res.project.code}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });

    document.getElementById("form-new-dept").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/departments", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("dept-name").value,
            code: document.getElementById("dept-code").value,
            budget: document.getElementById("dept-budget").value,
            lead: document.getElementById("dept-lead").value,
          }),
        });
        appState.data = res.state; e.target.reset();
        document.getElementById("dept-form-panel").classList.add("hidden");
        renderAll(); showNotice(`Created department ${res.department.code}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });

    document.getElementById("form-new-budget").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/budgets", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("bgt-name").value,
            period: document.getElementById("bgt-period").value,
            scope_type: document.getElementById("bgt-scope-type").value,
            scope_id: document.getElementById("bgt-scope-id").value || null,
            limit_amount: document.getElementById("bgt-limit").value,
            alert_threshold_pct: Number(document.getElementById("bgt-threshold").value) || 80,
          }),
        });
        appState.data = res.state; e.target.reset();
        document.getElementById("budget-form-panel").classList.add("hidden");
        renderAll(); showNotice(`Created budget ${res.budget.name}.`, "success");
      } catch (err) { showNotice(err.message, "error"); }
    });

    // AI Chat
    document.getElementById("chat-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = document.getElementById("chat-input").value.trim();
      if (!q) return;
      document.getElementById("chat-input").value = "";
      sendAssistantQuery(q);
    });

    // Sliders & reset
    document.getElementById("btn-export-clear-filters")?.addEventListener("click", () => {
      document.getElementById("export-from").value = "";
      document.getElementById("export-to").value = "";
      document.getElementById("export-project").value = "";
    });
    for (const [id, outId, fmt] of [
      ["rule-min-score", "rule-min-score-val", (v) => `${Math.round(v * 100)}%`],
      ["rule-tolerance", "rule-tolerance-val", (v) => `$${Number(v).toFixed(2)}`],
      ["rule-w-amount", "rule-w-amount-val", (v) => Number(v).toFixed(2)],
      ["rule-w-date", "rule-w-date-val", (v) => Number(v).toFixed(2)],
      ["rule-w-merchant", "rule-w-merchant-val", (v) => Number(v).toFixed(2)],
      ["rule-w-project", "rule-w-project-val", (v) => Number(v).toFixed(2)],
    ]) {
      document.getElementById(id).addEventListener("input", (e) => { document.getElementById(outId).textContent = fmt(e.target.value); });
    }
    document.getElementById("btn-apply-rules").addEventListener("click", async () => {
      appState.data = await api("/api/reconcile", {
        method: "POST",
        body: JSON.stringify({
          minScore: Number(document.getElementById("rule-min-score").value),
          amountTolerance: Number(document.getElementById("rule-tolerance").value),
          weights: {
            amount: Number(document.getElementById("rule-w-amount").value),
            date: Number(document.getElementById("rule-w-date").value),
            merchant: Number(document.getElementById("rule-w-merchant").value),
            project: Number(document.getElementById("rule-w-project").value),
          },
          preserveManual: true,
        }),
      });
      renderAll(); showNotice("Updated matching rules and recalculated scores.", "success");
    });

    document.getElementById("btn-reset-demo").addEventListener("click", async () => {
      appState.data = await api("/api/demo", { method: "POST" });
      renderAll(); setView("dashboard");
      showNotice("Sample dataset reset.", "success");
    });
  }

  async function init() {
    try {
      const saved = localStorage.getItem("rf_theme");
      if (saved === "light" || saved === "dark") applyTheme(saved);
    } catch {}

    bindEvents();
    await refreshAuthStatus();
    try {
      const samplesRes = await api("/api/demo/samples");
      appState.samples = samplesRes.samples || [];
      const sel = document.getElementById("intake-sample-select");
      for (const s of appState.samples) {
        const o = el("option", "", s.filename); o.value = s.filename; sel.appendChild(o);
      }
      if (appState.authStatus.auth_mode === "enforced" && !appState.user) {
        openAuthModal();
      } else {
        appState.data = await api("/api/state");
        renderAll();
      }
    } catch (err) {
      showNotice(`Unable to load ledger state: ${err.message}`, "error");
    }
  }

  init();
})();
