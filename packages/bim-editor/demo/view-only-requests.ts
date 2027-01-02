/**
 * A view-only page (`access=view`, #3500) says so on every request it sends to the local server, as it does on its
 * `/sync` socket, so the server's routes refuse its changes as the hub refuses its edits. Requests to other sites are
 * left as they are.
 */

/** `address` with `access=view` added when it is on this page's own server, else as it was. */
export function viewOnlyAddress(address: string | URL, page: string): string | URL {
  const url = new URL(address, page)
  if (url.origin !== new URL(page).origin) return address
  url.searchParams.set('access', 'view')
  return url.toString()
}

/** Marks every fetch and XMLHttpRequest this page sends to its own server. Call once, before the editor starts. */
export function markViewOnlyRequests(win: Pick<typeof globalThis, 'fetch' | 'location' | 'XMLHttpRequest'>): void {
  const page = () => win.location.href
  const fetch = win.fetch.bind(win)
  win.fetch = (input, init) => {
    if (input instanceof Request) return fetch(new Request(viewOnlyAddress(input.url, page()), input), init)
    return fetch(viewOnlyAddress(input, page()), init)
  }
  const open = win.XMLHttpRequest.prototype.open
  win.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, address: string | URL, async: boolean = true, username?: string | null, password?: string | null) {
    open.call(this, method, viewOnlyAddress(address, page()), async, username, password)
  }
}
