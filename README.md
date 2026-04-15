# Universal Log Reader

Universal Log Reader is a VS Code extension that opens logs in a structured, collapsible viewer.

## Current implementation status

The initial implementation is in place and includes:

- Command palette action: Open with Universal Log Reader
- Editor title action for log-like files
- Custom editor view for `.log`, `.txt`, and `.out` files
- Mixed-format entry parsing heuristics
- Timestamp detection and normalization to local-time display
- Log level detection with alias support
- Collapsible details for each entry
- Context block classification for JSON, XML, PHP-style output, SQL, stack traces, and plain text
- SQL copy action from details

## Format support matrix

### Full curated support (deterministic)

These formats currently have dedicated curated parsers and are treated as fully supported:

- Apache Combined access logs
- Nginx Access logs
- Nginx Error logs
- Laravel/Monolog canonical line logs

### Planned curated support

These formats are on the roadmap for deterministic curated support.

#### P0 (next)

- Common Log Format (CLF)
- Syslog RFC5424
- Syslog RFC3164 (BSD)
- Docker JSON/container logs
- Kubernetes CRI logs

#### P1

- Java Log4j/Log4j2 (JSON and common pattern layouts)
- Python logging formatter variants
- Node/Pino JSON logs
- Go logfmt logs
- IIS W3C logs
- AWS CloudWatch JSON logs
- GCP Cloud Logging JSON logs
- Azure Monitor/App Insights JSON logs

#### P2

- MySQL slow query logs
- PostgreSQL log prefix variants
- RabbitMQ logs
- Windows Event export formats

### Baseline heuristic support (best effort)

Even when a log format is not in curated support yet, the reader still provides heuristic parsing for:

- Plain text logs
- JSON log lines and blocks
- XML blocks
- PHP `print_r`/`var_dump` style output
- SQL snippets (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, etc.)
- Syslog-like and Apache-style timestamps

## Development

Install dependencies and compile:

```bash
npm install
npm run compile
```

Run extension in debug mode:

1. Open this folder in VS Code
2. Press `F5`
3. In the Extension Development Host, open a log file
4. Run command: Open with Universal Log Reader

## Package VSIX

```bash
npm run package
```

This generates a `.vsix` that can be installed in VS Code.
