/** @jest-environment node */
import { createDemoPinnedDrawings } from '../demo/local-pinned-drawings'
import { createDemoReferenceUnderlays, SAMPLE_REFERENCE_FILE, SAMPLE_REFERENCE_LINES, SAMPLE_REFERENCE_ROOT } from '../demo/quantity-reference'

test('enabling local coordination keeps the Showcase quantity reference available', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}))
  const host = createDemoPinnedDrawings(createDemoReferenceUnderlays())
  const projectId = 'showcase-demo'

  const files = await (await host.candidates({ projectId })).json()
  expect(files).toEqual({ files: [expect.objectContaining({ fileId: SAMPLE_REFERENCE_FILE })] })
  await host.pageInfo({ projectId, fileId: SAMPLE_REFERENCE_FILE, page: 1 })
  expect(fetcher).toHaveBeenLastCalledWith(`${SAMPLE_REFERENCE_ROOT}/page.json`, { cache: 'no-store' })
  const syntheticLinework = await (await host.linework({ url: `${SAMPLE_REFERENCE_ROOT}/linework.json` })).json()
  expect(syntheticLinework).toEqual({ segments: SAMPLE_REFERENCE_LINES })

  const pinnedRef = 'pinned:sample'
  await host.pageInfo({ projectId, fileId: pinnedRef, page: 1 })
  expect(fetcher).toHaveBeenLastCalledWith('/api/bim/pinned-drawings/page?ref=pinned%3Asample')
  await host.linework({ url: '/api/bim/pinned-drawings/lines?ref=pinned%3Asample' })
  expect(fetcher).toHaveBeenLastCalledWith('/api/bim/pinned-drawings/lines?ref=pinned%3Asample')
  expect(host.pinnedDrawings).toBeDefined()
  expect(() => host.linework({ url: '/some-unrelated/linework.json' })).toThrow('does not belong')
})
