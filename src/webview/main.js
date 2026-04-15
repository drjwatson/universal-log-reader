(() => {
  const vscode = acquireVsCodeApi();
  const configuredDefaultReaderMode =
    window.__ULR_DEFAULT_READER_MODE === "standard" ? "standard" : "curated";
  const configuredDefaultSummaryLayout =
    window.__ULR_DEFAULT_SUMMARY_LAYOUT === "table" ? "table" : "chips";

  const list = document.getElementById("list");
  const queryInput = document.getElementById("query");
  const levelSelect = document.getElementById("level");
  const parserTypeSelect = document.getElementById("parserType");
  const readerModeSelect = document.getElementById("readerMode");
  const summaryLayoutSelect = document.getElementById("summaryLayout");
  const statusClassFilter = document.getElementById("statusClassFilter");
  const methodFilter = document.getElementById("methodFilter");
  const channelFilter = document.getElementById("channelFilter");
  const severityFilter = document.getElementById("severityFilter");
  const toggleSettingsBtn = document.getElementById("toggleSettingsBtn");
  const loadPreviousBtn = document.getElementById("loadPreviousBtn");
  const pagerTop = document.getElementById("pagerTop");
  const settingsPanel = document.getElementById("settingsPanel");
  const fromTimeInput = document.getElementById("fromTime");
  const toTimeInput = document.getElementById("toTime");
  const autoTailInput = document.getElementById("autoTail");
  const countLabel = document.getElementById("count");

  if (
    !(list instanceof HTMLElement) ||
    !(queryInput instanceof HTMLInputElement) ||
    !(levelSelect instanceof HTMLSelectElement) ||
    !(parserTypeSelect instanceof HTMLSelectElement) ||
    !(readerModeSelect instanceof HTMLSelectElement) ||
    !(summaryLayoutSelect instanceof HTMLSelectElement) ||
    !(statusClassFilter instanceof HTMLSelectElement) ||
    !(methodFilter instanceof HTMLSelectElement) ||
    !(channelFilter instanceof HTMLInputElement) ||
    !(severityFilter instanceof HTMLInputElement) ||
    !(toggleSettingsBtn instanceof HTMLButtonElement) ||
    !(loadPreviousBtn instanceof HTMLButtonElement) ||
    !(pagerTop instanceof HTMLElement) ||
    !(settingsPanel instanceof HTMLElement) ||
    !(fromTimeInput instanceof HTMLInputElement) ||
    !(toTimeInput instanceof HTMLInputElement) ||
    !(autoTailInput instanceof HTMLInputElement) ||
    !(countLabel instanceof HTMLElement)
  ) {
    document.body.innerHTML =
      '<div style="padding:12px;color:var(--vscode-errorForeground)">Universal Log Reader failed to initialize UI controls. Close and reopen the viewer tab.</div>';
    return;
  }

  const initialState = vscode.getState() || {};
  let entries = [];
  let lastTotalEntries = 0;
  let lastLoadedEntries = 0;
  let hasReceivedEntries = false;
  let summaryLayoutPinned = typeof initialState.summaryLayout === "string";
  let isLoadingMore = false;
  let ignoreScrollAutoTailDisableUntil = 0;
  const expandedEntryIds = new Set();

  if (typeof initialState.autoTail === "boolean") {
    autoTailInput.checked = initialState.autoTail;
  }
  if (typeof initialState.from === "string") {
    fromTimeInput.value = initialState.from;
  }
  if (typeof initialState.to === "string") {
    toTimeInput.value = initialState.to;
  }
  if (typeof initialState.parserType === "string") {
    parserTypeSelect.value = initialState.parserType;
  }
  if (typeof initialState.readerMode === "string") {
    readerModeSelect.value = initialState.readerMode;
  } else {
    readerModeSelect.value = configuredDefaultReaderMode;
  }
  if (typeof initialState.summaryLayout === "string") {
    summaryLayoutSelect.value = initialState.summaryLayout;
  } else {
    summaryLayoutSelect.value = configuredDefaultSummaryLayout;
  }
  if (typeof initialState.statusClass === "string") {
    statusClassFilter.value = initialState.statusClass;
  }
  if (typeof initialState.method === "string") {
    methodFilter.value = initialState.method;
  }
  if (typeof initialState.channel === "string") {
    channelFilter.value = initialState.channel;
  }
  if (typeof initialState.severity === "string") {
    severityFilter.value = initialState.severity;
  }

  function escapeHtml(value) {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function colorLevel(level) {
    return `<span class="level ${escapeHtml(level)}">${escapeHtml(level)}</span>`;
  }

  function highlightByType(type, formatted) {
    let html = escapeHtml(formatted);

    if (type === "sql") {
      html = html.replace(
        /\b(SELECT|FROM|WHERE|LEFT JOIN|RIGHT JOIN|INNER JOIN|OUTER JOIN|GROUP BY|ORDER BY|HAVING|LIMIT|INSERT INTO|VALUES|UPDATE|SET|DELETE|AND|OR)\b/gi,
        "<span class=\"tok-keyword\">$1</span>"
      );
    } else if (type === "json") {
      html = html.replace(/(&quot;[^&]*&quot;)(\s*:)/g, "<span class=\"tok-key\">$1</span>$2");
      html = html.replace(/:\s*(-?\d+(?:\.\d+)?)/g, ": <span class=\"tok-number\">$1</span>");
      html = html.replace(/:\s*(true|false|null)/gi, ": <span class=\"tok-keyword\">$1</span>");
    } else if (type === "xml") {
      html = html.replace(/(&lt;\/?[^&]*?&gt;)/g, "<span class=\"tok-tag\">$1</span>");
    } else if (type === "php") {
      html = html.replace(/(=&gt;)/g, "<span class=\"tok-keyword\">$1</span>");
      html = html.replace(/(\[[^\]]+\])/g, "<span class=\"tok-key\">$1</span>");
    }

    return html;
  }

  function saveState() {
    vscode.setState({
      autoTail: autoTailInput.checked,
      from: fromTimeInput.value,
      to: toTimeInput.value,
      parserType: parserTypeSelect.value,
      readerMode: readerModeSelect.value,
      summaryLayout: summaryLayoutSelect.value,
      statusClass: statusClassFilter.value,
      method: methodFilter.value,
      channel: channelFilter.value,
      severity: severityFilter.value
    });
  }

  function parserTypesIn(entriesToRender) {
    return Array.from(new Set(entriesToRender.map((entry) => entry.parserType)));
  }

  function isKnownParser(parserType) {
    return parserType && parserType !== "generic";
  }

  function tableColumnClass(tableColumns) {
    return `table-cols-${tableColumns.length}`;
  }

  function chosenParserFor(entriesToRender) {
    const parsers = parserTypesIn(entriesToRender);
    return parserTypeSelect.value === "all" ? (parsers.length === 1 ? parsers[0] : "generic") : parserTypeSelect.value;
  }

  function updateStickyOffsets() {
    const header = document.querySelector("header");
    if (header instanceof HTMLElement) {
      document.documentElement.style.setProperty("--header-height", `${header.offsetHeight}px`);
    }
  }

  function updateCountLabel() {
    if (lastTotalEntries <= 0) {
      countLabel.textContent = "0 entries";
      return;
    }
    if (lastTotalEntries > lastLoadedEntries) {
      countLabel.textContent = `Showing latest ${lastLoadedEntries} entries of ${lastTotalEntries}`;
      return;
    }
    countLabel.textContent = `${lastTotalEntries} entries`;
  }

  function disableAutoTail() {
    if (!autoTailInput.checked) {
      return;
    }
    autoTailInput.checked = false;
    saveState();
  }

  function scrollToBottom() {
    ignoreScrollAutoTailDisableUntil = performance.now() + 300;
    const top = Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight
    );
    window.scrollTo({ top, behavior: "auto" });
    document.documentElement.scrollTop = top;
    document.body.scrollTop = top;
  }

  function tableColumnsForParser(parserType) {
    if (parserType === "apache-combined" || parserType === "nginx-access") {
      return [
        { key: "method", label: "Method" },
        { key: "path", label: "Path" },
        { key: "status", label: "Status" },
        { key: "latency", label: "Latency" },
        { key: "clientIp", label: "Client IP" },
        { key: "userAgent", label: "User Agent" },
        { key: "message", label: "Message" }
      ];
    }
    if (parserType === "nginx-error") {
      return [
        { key: "severity", label: "Severity" },
        { key: "module", label: "Module" },
        { key: "requestPath", label: "Request Path" },
        { key: "upstream", label: "Upstream" },
        { key: "errno", label: "Errno" },
        { key: "message", label: "Message" }
      ];
    }
    if (parserType === "laravel-monolog") {
      return [
        { key: "channel", label: "Channel" },
        { key: "module", label: "Module" },
        { key: "correlation", label: "Correlation" },
        { key: "message", label: "Message" }
      ];
    }
    return null;
  }

  function updateMethodOptions() {
    const parserType = parserTypeSelect.value;
    const methods = Array.from(
      new Set(
        entries
          .filter((entry) => (parserType === "all" ? true : entry.parserType === parserType))
          .map((entry) => entry.summaryFields?.method)
          .filter((value) => typeof value === "string" && value.length > 0)
      )
    ).sort();

    const current = methodFilter.value;
    const options = [`<option value="all">All methods</option>`]
      .concat(methods.map((method) => `<option value="${escapeHtml(method)}">${escapeHtml(method)}</option>`));
    methodFilter.innerHTML = options.join("");
    if (methods.includes(current)) {
      methodFilter.value = current;
    } else {
      methodFilter.value = "all";
    }
  }

  function updateFormatFilterVisibility() {
    const parserType = parserTypeSelect.value;
    const curated = readerModeSelect.value === "curated";

    summaryLayoutSelect.classList.toggle("hidden-control", !curated);

    const accessParser = parserType === "apache-combined" || parserType === "nginx-access";
    const nginxErrParser = parserType === "nginx-error";
    const laravelParser = parserType === "laravel-monolog";

    statusClassFilter.classList.toggle("hidden-control", !(curated && accessParser));
    methodFilter.classList.toggle("hidden-control", !(curated && accessParser));
    channelFilter.classList.toggle("hidden-control", !(curated && laravelParser));
    severityFilter.classList.toggle("hidden-control", !(curated && nginxErrParser));
  }

  function render(entriesToRender) {
    const readerMode = readerModeSelect.value;
    const summaryLayout = summaryLayoutSelect.value;

    if (entriesToRender.length === 0) {
      list.innerHTML = '<div class="kpi">No entries match the current filter.</div>';
      return;
    }

    const parsers = parserTypesIn(entriesToRender);
    const chosenParser = chosenParserFor(entriesToRender);
    const knownSingleParser = isKnownParser(chosenParser) && parsers.length === 1;
    const tableColumns = readerMode === "curated" && summaryLayout === "table" ? tableColumnsForParser(chosenParser) : null;
    const canTable = tableColumns && knownSingleParser;
    const showParserLabel = !(readerMode === "curated" && knownSingleParser);
    const columnClass = tableColumns ? tableColumnClass(tableColumns) : "";
    const headerHtml = canTable
      ? `
          <section class="table-head">
            <div class="table-grid ${escapeHtml(columnClass)}">
              <span class="th">Time</span>
              <span class="th">Level</span>
              ${tableColumns.map((column) => `<span class="th">${escapeHtml(column.label)}</span>`).join("")}
              <span class="th">Actions</span>
            </div>
          </section>
        `
      : "";

    const tableHint =
      readerMode === "curated" && summaryLayout === "table" && !canTable
        ? '<div class="kpi">Table view requires a single curated parser type. Choose a parser from the parser filter.</div>'
        : "";

    list.innerHTML = `${tableHint}${headerHtml}` + entriesToRender
      .map((entry) => {
        const blocks = entry.blocks
          .map((block, blockIndex) => {
            const copySql =
              block.type === "sql"
                ? `<button data-copy-sql="${entry.id}" data-block-index="${blockIndex}">Copy SQL</button>`
                : "";
            return `
              <div class="block">
                <h4>${escapeHtml(block.type)} ${copySql}</h4>
                <pre><code>${highlightByType(block.type, block.formatted)}</code></pre>
              </div>
            `;
          })
          .join("");

        const hasStructuredBlocks = entry.blocks.some((block) => block.type !== "text");
        const chips = (entry.summaryChips || [])
          .map((chip) => `<span class="chip"><span class="chip-key">${escapeHtml(chip.key)}</span>: ${escapeHtml(chip.value)}</span>`)
          .join("");

        const tags = (entry.tags || [])
          .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
          .join("");

        const lineRange = `${entry.lineStart}-${entry.lineEnd}`;
        const timestampDisplay = entry.timestamp.display || "No timestamp";
        const tableCells = (tableColumns || [])
          .map((column) => {
            const value = entry.summaryFields?.[column.key] || "-";
            return `<span class="td">${escapeHtml(value)}</span>`;
          })
          .join("");

        const parserBadge = showParserLabel
          ? `<span class="parser-badge parser-${escapeHtml(entry.parserType)}" title="${escapeHtml(entry.parserLabel)}">${escapeHtml(entry.parserLabel)}</span>`
          : '<span class="parser-slot"></span>';
        const parserInfo = showParserLabel
          ? ` | Parser: ${escapeHtml(entry.parserLabel)} (${Math.round((entry.parserConfidence || 0) * 100)}%)`
          : "";
        const expandedClass = expandedEntryIds.has(entry.id) ? " expanded" : "";

        const curatedSummary = `
            <div class="summary">
              <span class="meta">${escapeHtml(timestampDisplay)}</span>
              ${colorLevel(entry.level)}
              ${parserBadge}
              ${tags ? `<span class="tags">${tags}</span>` : "<span class=\"tags\"></span>"}
              <span class="summary-chips">${chips}</span>
              <span class="title" title="${escapeHtml(entry.title)}">${escapeHtml(entry.shortTitle)}</span>
              <button data-copy-entry="${escapeHtml(entry.id)}">Copy</button>
              <button data-toggle="${escapeHtml(entry.id)}">Details</button>
            </div>
        `;

        const tableSummary = `
            <div class="summary table-summary ${escapeHtml(columnClass)}">
              <span class="td meta">${escapeHtml(timestampDisplay)}</span>
              <span class="td">${colorLevel(entry.level)}</span>
              ${tableCells}
              <span class="td actions">
                <button data-copy-entry="${escapeHtml(entry.id)}">Copy</button>
                <button data-toggle="${escapeHtml(entry.id)}">Details</button>
              </span>
            </div>
        `;

        const standardSummary = `
            <div class="summary standard-mode">
              <span class="meta">${escapeHtml(timestampDisplay)}</span>
              ${colorLevel(entry.level)}
              <span class="title" title="${escapeHtml(entry.title)}">${escapeHtml(entry.shortTitle)}</span>
              <button data-copy-entry="${escapeHtml(entry.id)}">Copy</button>
              <button data-toggle="${escapeHtml(entry.id)}">Details</button>
            </div>
        `;

        return `
          <section class="entry ${escapeHtml(entry.level)}${expandedClass}" id="${escapeHtml(entry.id)}">
            ${readerMode === "standard" ? standardSummary : canTable ? tableSummary : curatedSummary}
            <div class="details">
              <div class="kpi">
                <button class="link-like" data-open-range-start="${entry.lineStart}" data-open-range-end="${entry.lineEnd}">Lines ${escapeHtml(lineRange)}</button>
                | Level confidence: ${Math.round(entry.levelConfidence * 100)}%
                ${parserInfo}
              </div>
              <div class="block">
                <h4>Full Title</h4>
                <pre>${escapeHtml(entry.title)}</pre>
              </div>
              ${entry.context && !hasStructuredBlocks ? `<div class="block"><h4>Context</h4><pre>${escapeHtml(entry.context)}</pre></div>` : ""}
              ${blocks}
              <div class="kpi">
                Raw timestamp: ${escapeHtml(entry.timestamp.raw || "(none)")} | Normalized: ${escapeHtml(entry.timestamp.normalized || "(none)")}
              </div>
            </div>
          </section>
        `;
      })
      .join("");
  }

  function applyFilter() {
    const query = queryInput.value.trim().toLowerCase();
    const level = levelSelect.value;
    const parserType = parserTypeSelect.value;
    const readerMode = readerModeSelect.value;
    let summaryLayout = summaryLayoutSelect.value;
    const statusClass = statusClassFilter.value;
    const method = methodFilter.value;
    const channel = channelFilter.value.trim().toLowerCase();
    const severity = severityFilter.value.trim().toLowerCase();
    const from = fromTimeInput.value;
    const to = toTimeInput.value;
    const fromMs = from ? Date.parse(from) : null;
    const toMs = to ? Date.parse(to) : null;

    const filtered = entries.filter((entry) => {
      const matchesLevel = level === "all" ? true : entry.level === level;
      const matchesParser = parserType === "all" ? true : entry.parserType === parserType;
      const entryMethod = (entry.summaryFields?.method || "").toLowerCase();
      const entryChannel = (entry.summaryFields?.channel || "").toLowerCase();
      const entrySeverity = (entry.summaryFields?.severity || "").toLowerCase();
      const statusCode = Number(entry.summaryFields?.status || "0");
      const hay = `${entry.title}\n${entry.context}`.toLowerCase();
      const matchesQuery = query ? hay.includes(query) : true;
      const matchesStatusClass =
        statusClass === "all"
          ? true
          : statusClass === "2xx"
            ? statusCode >= 200 && statusCode < 300
            : statusClass === "3xx"
              ? statusCode >= 300 && statusCode < 400
              : statusClass === "4xx"
                ? statusCode >= 400 && statusCode < 500
                : statusCode >= 500 && statusCode < 600;
      const matchesMethod = method === "all" ? true : entryMethod === method.toLowerCase();
      const matchesChannel = channel ? entryChannel.includes(channel) : true;
      const matchesSeverity = severity ? entrySeverity.includes(severity) : true;
      let matchesRange = true;
      if (fromMs !== null || toMs !== null) {
        if (!entry.timestamp.normalized) {
          matchesRange = false;
        } else {
          const entryMs = Date.parse(entry.timestamp.normalized);
          matchesRange =
            Number.isFinite(entryMs) &&
            (fromMs === null || entryMs >= fromMs) &&
            (toMs === null || entryMs <= toMs);
        }
      }
      return (
        matchesLevel &&
        matchesParser &&
        matchesQuery &&
        matchesStatusClass &&
        matchesMethod &&
        matchesChannel &&
        matchesSeverity &&
        matchesRange
      );
    });

    if (readerMode === "curated" && !summaryLayoutPinned) {
      const chosenParser = chosenParserFor(filtered);
      const defaultLayout = isKnownParser(chosenParser) ? "table" : configuredDefaultSummaryLayout;
      if (summaryLayoutSelect.value !== defaultLayout) {
        summaryLayoutSelect.value = defaultLayout;
      }
      summaryLayout = summaryLayoutSelect.value;
    }

    render(filtered);
    saveState();
    vscode.postMessage({
      type: "filter",
      payload: {
        query,
        level,
        parserType,
        readerMode,
        summaryLayout,
        statusClass,
        method,
        channel,
        severity,
        from,
        to
      }
    });
  }

  queryInput.addEventListener("input", () => applyFilter());
  levelSelect.addEventListener("change", () => applyFilter());
  parserTypeSelect.addEventListener("change", () => {
    updateMethodOptions();
    updateFormatFilterVisibility();
    applyFilter();
  });
  readerModeSelect.addEventListener("change", () => {
    updateFormatFilterVisibility();
    applyFilter();
  });
  summaryLayoutSelect.addEventListener("change", () => {
    summaryLayoutPinned = true;
    applyFilter();
  });
  statusClassFilter.addEventListener("change", () => applyFilter());
  methodFilter.addEventListener("change", () => applyFilter());
  channelFilter.addEventListener("input", () => applyFilter());
  severityFilter.addEventListener("input", () => applyFilter());
  fromTimeInput.addEventListener("change", () => applyFilter());
  toTimeInput.addEventListener("change", () => applyFilter());
  autoTailInput.addEventListener("change", () => {
    saveState();
    if (autoTailInput.checked) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => scrollToBottom());
      });
    }
  });
  toggleSettingsBtn.addEventListener("click", () => {
    settingsPanel.open = !settingsPanel.open;
    requestAnimationFrame(updateStickyOffsets);
  });
  loadPreviousBtn.addEventListener("click", () => {
    if (isLoadingMore) {
      return;
    }
    isLoadingMore = true;
    loadPreviousBtn.disabled = true;
    loadPreviousBtn.textContent = "Loading...";
    vscode.postMessage({ type: "loadPrevious" });
  });
  window.addEventListener(
    "scroll",
    () => {
      if (!autoTailInput.checked) {
        return;
      }
      if (performance.now() <= ignoreScrollAutoTailDisableUntil) {
        return;
      }
      disableAutoTail();
    },
    { passive: true }
  );
  settingsPanel.addEventListener("toggle", () => {
    requestAnimationFrame(updateStickyOffsets);
  });
  window.addEventListener("resize", updateStickyOffsets);

  list.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const toggleId = target.getAttribute("data-toggle");
    if (toggleId) {
      const section = document.getElementById(toggleId);
      if (section) {
        disableAutoTail();
        const expanded = section.classList.toggle("expanded");
        if (expanded) {
          expandedEntryIds.add(toggleId);
        } else {
          expandedEntryIds.delete(toggleId);
        }
      }
      return;
    }

    const copyEntryId = target.getAttribute("data-copy-sql");
    if (copyEntryId) {
      const blockIndex = Number(target.getAttribute("data-block-index") ?? "0");
      vscode.postMessage({
        type: "copySql",
        payload: {
          entryId: copyEntryId,
          blockIndex
        }
      });
      return;
    }

    const entryId = target.getAttribute("data-copy-entry");
    if (entryId) {
      vscode.postMessage({
        type: "copyEntry",
        payload: {
          entryId
        }
      });
      return;
    }

    const rangeStart = target.getAttribute("data-open-range-start");
    const rangeEnd = target.getAttribute("data-open-range-end");
    if (rangeStart && rangeEnd) {
      vscode.postMessage({
        type: "openRange",
        payload: {
          lineStart: Number(rangeStart),
          lineEnd: Number(rangeEnd)
        }
      });
    }
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message?.type === "loadEntries") {
      const previousTotal = lastTotalEntries;
      const wasManualLoadPrevious = isLoadingMore;
      entries = message.payload.entries;
      const entryIds = new Set(entries.map((entry) => entry.id));
      expandedEntryIds.forEach((entryId) => {
        if (!entryIds.has(entryId)) {
          expandedEntryIds.delete(entryId);
        }
      });
      lastLoadedEntries = entries.length;
      lastTotalEntries = message.payload.totalEntries;
      updateCountLabel();
      isLoadingMore = false;
      loadPreviousBtn.disabled = false;
      loadPreviousBtn.textContent = "Load Previous";
      pagerTop.classList.toggle("hidden", !message.payload.truncated);
      const parserType = message.payload.parserType;
      if (
        parserTypeSelect.value === "all" &&
        ["all", "generic", "apache-combined", "nginx-access", "nginx-error", "laravel-monolog"].includes(parserType)
      ) {
        parserTypeSelect.value = parserType;
      }
      updateMethodOptions();
      updateFormatFilterVisibility();
      applyFilter();
      const grew = message.payload.totalEntries > previousTotal;
      const firstLoad = !hasReceivedEntries;
      hasReceivedEntries = true;
      requestAnimationFrame(() => {
        updateStickyOffsets();
        if (autoTailInput.checked && !wasManualLoadPrevious && (firstLoad || grew)) {
          requestAnimationFrame(() => scrollToBottom());
        }
      });
      return;
    }

    if (message?.type === "loadError") {
      countLabel.textContent = "Load failed";
      list.innerHTML = `<div class="kpi">Failed to parse file: ${escapeHtml(message.payload?.message || "Unknown error")}</div>`;
    }
  });

  updateMethodOptions();
  updateFormatFilterVisibility();
  updateStickyOffsets();
  vscode.postMessage({ type: "ready" });
})();
