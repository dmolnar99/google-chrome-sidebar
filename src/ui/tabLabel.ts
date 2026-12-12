/** The fields of a Chrome tab that its row shows. */
export interface TabLabelSource {
  title?: string;
  url?: string;
  pendingUrl?: string;
}

/**
 * What to call a tab. Until its first page responds, Chrome gives it no title or address, only
 * the address it's heading to, so show that site's name.
 */
export function tabLabel(tab: TabLabelSource): string {
  return tab.title || tab.url || hostname(tab.pendingUrl) || 'Loading…';
}

function hostname(url: string | undefined) {
  return url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
}
