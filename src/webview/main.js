(() => {
  const vscode = acquireVsCodeApi();

  const list = document.getElementById("list");
  const queryInput = document.getElementById("query");
  const levelSelect = document.getElementById("level");
  const fromTimeInput = document.getElementById("fromTime");
  const toTimeInput = document.getElementById("toTime");
  const autoTailInput = document.getElementById("autoTail");
  const countLabel = document.getElementById("count");

  if (
    !(list instanceof HTMLElement) ||
    !(queryInput instanceof HTMLInputElement) ||
    !(levelSelect instanceof HTMLSelectElement) ||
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

  if (typeof initialState.autoTail === "boolean") {
    autoTailInput.checked = initialState.autoTail;
  }
  if (typeof initialState.from === "string") {
    fromTimeInput.value = initialState.from;
  }
  if (typeof initialState.to === "string") {
    toTimeInput.value = initialState.to;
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
      to: toTimeInput.value
    });
  }

  function render(entriesToRender) {
    countLabel.textContent = `${entriesToRender.length} entries`;

    if (entriesToRender.length === 0) {
      list.innerHTML = '<div class="kpi">No entries match the current filter.</div>';
      return;
    }

    list.innerHTML = entriesToRender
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

        const tags = (entry.tags || [])
          .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
          .join("");

        const lineRange = `${entry.lineStart}-${entry.lineEnd}`;
        const timestampDisplay = entry.timestamp.display || "No timestamp";
        return `
          <section class="entry ${escapeHtml(entry.level)}" id="${escapeHtml(entry.id)}">
            <div class="summary">
              <span class="meta">${escapeHtml(timestampDisplay)}</span>
              ${colorLevel(entry.level)}
              ${tags ? `<span class="tags">${tags}</span>` : "<span class=\"tags\"></span>"}
              <span class="title" title="${escapeHtml(entry.title)}">${escapeHtml(entry.shortTitle)}</span>
              <button data-copy-entry="${escapeHtml(entry.id)}">Copy</button>
              <button data-toggle="${escapeHtml(entry.id)}">Details</button>
            </div>
            <div class="details">
              <div class="kpi">
                <button class="link-like" data-open-range-start="${entry.lineStart}" data-open-range-end="${entry.lineEnd}">Lines ${escapeHtml(lineRange)}</button>
                | Level confidence: ${Math.round(entry.levelConfidence * 100)}%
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
    const from = fromTimeInput.value;
    const to = toTimeInput.value;
    const fromMs = from ? Date.parse(from) : null;
    const toMs = to ? Date.parse(to) : null;

    const filtered = entries.filter((entry) => {
      const matchesLevel = level === "all" ? true : entry.level === level;
      const hay = `${entry.title}\n${entry.context}`.toLowerCase();
      const matchesQuery = query ? hay.includes(query) : true;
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
      return matchesLevel && matchesQuery && matchesRange;
    });

    render(filtered);
    saveState();
    vscode.postMessage({
      type: "filter",
      payload: {
        query,
        level,
        from,
        to
      }
    });
  }

  queryInput.addEventListener("input", () => applyFilter());
  levelSelect.addEventListener("change", () => applyFilter());
  fromTimeInput.addEventListener("change", () => applyFilter());
  toTimeInput.addEventListener("change", () => applyFilter());
  autoTailInput.addEventListener("change", () => saveState());

  list.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const toggleId = target.getAttribute("data-toggle");
    if (toggleId) {
      const section = document.getElementById(toggleId);
      if (section) {
        section.classList.toggle("expanded");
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
      entries = message.payload.entries;
      applyFilter();
      const truncateBanner = document.getElementById("truncate");
      if (truncateBanner) {
        truncateBanner.classList.toggle("hidden", !message.payload.truncated);
        truncateBanner.textContent = message.payload.truncated
          ? `Showing first ${entries.length} entries of ${message.payload.totalEntries}.`
          : "";
      }

      const grew = message.payload.totalEntries > lastTotalEntries;
      lastTotalEntries = message.payload.totalEntries;
      if (autoTailInput.checked && grew) {
        requestAnimationFrame(() => {
          window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
        });
      }
      return;
    }

    if (message?.type === "loadError") {
      countLabel.textContent = "Load failed";
      list.innerHTML = `<div class="kpi">Failed to parse file: ${escapeHtml(message.payload?.message || "Unknown error")}</div>`;
    }
  });

  vscode.postMessage({ type: "ready" });
})();
