# DataHub 0.6.2

The web Worker reads the public audit via raw GitHub and two Contents API representations. The hourly GitHub Actions job refreshes only the filtered static snapshot if the audit changes and the quarantine reference matches. No writes to the operational repository, no credentials for upstream, no vendor prices or personal data. A successful scheduled refresh must be checked separately from Cloudflare deployment; the schedule is best effort. If a source fails or is older, the previous snapshot is retained with its original timestamp.
