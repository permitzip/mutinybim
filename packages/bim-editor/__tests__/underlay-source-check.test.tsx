/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { UnderlaySourceCheck } from '../src/editor/spaces/UnderlaySourceCheck'

// Independently known SHA-256 of the bytes 97, 98, 99.
const digest = 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

describe.each(['light', 'dark'] as const)('Check original drawing in %s mode', (colorScheme) => {
  it('accepts a renamed exact copy, distinguishes changed bytes, and offers a retry on an unreadable file', async () => {
    render(
      <MutinyThemeProvider colorScheme={colorScheme}>
        <UnderlaySourceCheck name="A-101.dxf" digest={digest} />
      </MutinyThemeProvider>,
    )
    const control = screen.getByLabelText('Check original file for A-101.dxf')
    fireEvent.change(control, { target: { files: [{ name: 'relocated.dxf', arrayBuffer: async () => new Uint8Array([97, 98, 99]).buffer }] } })
    await screen.findByText('This file matches the one linked.')
    fireEvent.change(control, { target: { files: [{ name: 'A-101.dxf', arrayBuffer: async () => new Uint8Array([97, 98, 100]).buffer }] } })
    await screen.findByText(/This file differs from the one linked/)
    fireEvent.change(control, { target: { files: [{ name: 'unavailable.dxf', arrayBuffer: async () => { throw new Error('test read failure') } }] } })
    await screen.findByText(/Could not read the file/)
    expect((control as HTMLInputElement).disabled).toBe(false)
  })
})
