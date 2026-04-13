(() => {
  const vscode = acquireVsCodeApi();

  const list = document.getElementById("list");
  const queryInput = document.getElementById("query");
  const levelSelect = document.getElementById("level");
  const countLabel = document.getElementById("count");

  let entries = [];

  function escapeHtml(value) {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function colorLevel(level) {
    return `<span class="level">${escapeHtml(level)}</span>`;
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
                <pre>${escapeHtml(block.formatted)}</pre>
              </div>
            `;
          })
          .join("");

        const lineRange = `${entry.lineStart}-${entry.lineEnd}`;
        const timestampDisplay = entry.timestamp.display || "No timestamp";
        return `
          <section class="entry ${escapeHtml(entry.level)}" id="${escapeHtml(entry.id)}">
            <div class="summary">
              <span class="meta">${escapeHtml(timestampDisplay)}</span>
              ${colorLevel(entry.level)}
              <span class="title" title="${escapeHtml(entry.title)}">${escapeHtml(entry.shortTitle)}</span>
              <button data-toggle="${escapeHtml(entry.id)}">Details</button>
            </div>
            <div class="details">
              <div class="kpi">Lines ${escapeHtml(lineRange)} | Level confidence: ${Math.round(entry.levelConfidence * 100)}%</div>
              <div class="block">
                <h4>Full Title</h4>
                <pre>${escapeHtml(entry.title)}</pre>
              </div>
              ${entry.context ? `<div class="block"><h4>Context</h4><pre>${escapeHtml(entry.context)}</pre></div>` : ""}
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
    const filtered = entries.filter((entry) => {
      const matchesLevel = level === "all" ? true : entry.level === level;
      const hay = `${entry.title}\n${entry.context}`.toLowerCase();
      const matchesQuery = query ? hay.includes(query) : true;
      return matchesLevel && matchesQuery;
    });
    render(filtered);
    vscode.postMessage({
      type: "filter",
      payload: {
        query,
        level
      }
    });
  }

  queryInput.addEventListener("input", () => applyFilter());
  levelSelect.addEventListener("change", () => applyFilter());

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
    }
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message?.type === "loadEntries") {
      entries = message.payload.entries;
      render(entries);
      const truncateBanner = document.getElementById("truncate");
      if (truncateBanner) {
        truncateBanner.classList.toggle("hidden", !message.payload.truncated);
        truncateBanner.textContent = message.payload.truncated
          ? `Showing first ${entries.length} entries of ${message.payload.totalEntries}.`
          : "";
      }
    }
  });

  vscode.postMessage({ type: "ready" });
})();
