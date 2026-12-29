import log from 'electron-log/node'

// Never log window titles, file paths, mask positions or pixels. Diagnostics
// must stay safe to share. See SECURITY.md.
log.transports.file.maxSize = 1024 * 1024
log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}'

export const logger = log
