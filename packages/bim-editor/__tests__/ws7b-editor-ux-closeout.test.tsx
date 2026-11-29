// @mutinybim-bare-kernel
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asElementId,
  executeCommand,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type ModelState,
  type Revision,
  type RunFitting,
  type RunSegment,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { PLUMBING_GAS_PACK } from '@permitzip/bim-pack-plumbing'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import {
  DEFAULT_SNAP_GRID_MM,
  SNAP_GRID_OPTIONS,
  setSnapGridMm,
  snapDragHint,
  snapGridLabel,
} from '../src/editor/snap-grid'
import { buildingModelRibbon, type BuildingModelRibbonContext } from '../src/editor/building-model-ribbon'
import { similarStartFor } from '../src/editor/create-similar'
import { routeChoicesLike } from '../src/editor/route-like'
import { DEFAULT_ROUTE, elbowFamiliesFor, routeFittings } from '../src/editor/RoutePanel'
import {
  buildRouteFallbackGhost,
  isSegmentStillVertical,
  normalizeVerticalSegmentDrag,
} from '../src/editor/model-session'
import {
  SelectionContextMenu,
  resolve3dHideCategoryPatch,
  resolve3dHideElementsPatch,
} from '../src/editor/views-sheets/SelectionContextMenu'
import { ViewPropertiesPanel } from '../src/editor/views-sheets/ViewPropertiesPanel'
import { prioritizePickIds } from '../src/editor/view-input/ModelDrawingLayer'
import { shouldLockRoomsByDefault } from '../src/editor/BuildingModelSurface'
import { AddonsPreview } from '../src/editor/settings/AddonsPreview'

const PLUMBING_SET = PackSet.create([PLUMBING_GAS_PACK])

function run(model: ModelState, cmd: Command): ModelState {
  const res = withPackSet(PLUMBING_SET, () => withUpgradePolicy(() => true, () => executeCommand(model, cmd)))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: 'ws7b-test', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return run(empty, { type: 'create_level', levelId: 'lvl-1', name: 'L1', elevationMm: 0 })
}

function minimalRibbonCtx(overrides: Partial<BuildingModelRibbonContext> = {}): BuildingModelRibbonContext {
  return {
    tool: 'select',
    chooseTool: jest.fn(),
    canEdit: true,
    editBlocked: null,
    modelToolsOff: false,
    sheetLabel: null,
    openView: null,
    openSheet: null,
    planOpen: false,
    drawingOpen: null,
    drawingTool: 'select',
    drawingTools: ['select', 'text', 'line', 'tag', 'dimension'],
    setDrawingTool: jest.fn(),
    lastDetailShape: 'line',
    openModel: jest.fn(),
    viewDisplay: 'model',
    setViewDisplay: jest.fn(),
    request: jest.fn(),
    sectionDrawing: false,
    toggleSection: jest.fn(),
    routeAs: jest.fn(),
    route: {
      kind: 'duct',
      axisLock: 'auto',
      setAxisLock: jest.fn(),
      riseStyle: 'vertical',
      setRiseStyle: jest.fn(),
      offsetArmed: false,
      toggleOffset: jest.fn(),
      inheritArmed: false,
      toggleInherit: jest.fn(),
      chooseElbow: jest.fn(),
      chooseTakeoff: jest.fn(),
      finishBlocked: null,
      finish: jest.fn(),
      stop: jest.fn(),
    },
    boxFilter: { duct: true, pipe: true, parts: true },
    setBoxFilter: jest.fn(),
    boxSelect: jest.fn(),
    parts: { newPart: jest.fn(), newBlocked: null, editPart: jest.fn(), editBlocked: null, inPlace: jest.fn(), inPlaceBlocked: null, inPlaceActive: false },
    selection: null,
    clearSelection: jest.fn(),
    deleteSelected: jest.fn(),
    resizeSelected: jest.fn(),
    splitSelected: jest.fn(),
    chooseFittingType: jest.fn(),
    reducerShape: jest.fn(),
    focusRunInsulation: jest.fn(),
    showPressure: jest.fn(),
    editType: jest.fn(),
    createSimilar: jest.fn(),
    addElbowOnRun: jest.fn(),
    snapGrid: { mm: DEFAULT_SNAP_GRID_MM, set: jest.fn() },
    viewGraphics: null,
    live3dOpen: true,
    projection: 'perspective',
    toggleProjection: jest.fn(),
    crop3d: { active: true, on: false, shown: false, toggleOn: jest.fn(), toggleShown: jest.fn(), toSelection: jest.fn(), newView: jest.fn(), reset: jest.fn(), selectionBlocked: null },
    workingAngle: { active: false, label: '', startPick: jest.fn(), clear: jest.fn(), alignCrop: jest.fn(), alignCropBlocked: null },
    sectionBoxOn: false,
    toggleSectionBox: jest.fn(),
    fitAll: jest.fn(),
    schedule: { openEquipmentList: jest.fn(), loadSchedules: [], openBuiltinList: jest.fn() },
    manage: { openProjectInfo: jest.fn(), openModelSettings: jest.fn(), openAddons: jest.fn(), openCodes: jest.fn(), openConnectAgent: jest.fn(), openParameters: jest.fn() },
    organization: { openTagStyles: jest.fn(), openFilters: jest.fn(), openPhases: jest.fn(), openGroups: jest.fn(), openTextStyles: jest.fn(), openKeynotes: jest.fn(), openLineStyles: jest.fn(), openTemplates: jest.fn(), openProjectParams: jest.fn() },
    coordinates: { openDialog: jest.fn(), toggleOrigin: jest.fn(), originShown: false, pickNorth: jest.fn(), pickingNorth: false },
    ...overrides,
  } as BuildingModelRibbonContext
}

describe('WS-7b Batch A (1): 1" default snap grid + drag hints + Views/Modify ribbon selectors', () => {
  beforeEach(() => {
    localStorage.clear()
    setSnapGridMm(DEFAULT_SNAP_GRID_MM, 'eng-1')
  })

  test('defaults to 1" (25.4 mm), offers Off / 1/2" / 1" / 2" / 3" / 6" / 12", and formats drag hints clearly', () => {
    expect(DEFAULT_SNAP_GRID_MM).toBeCloseTo(25.4, 2)
    expect(SNAP_GRID_OPTIONS.map((o) => o.shortLabel)).toEqual(['Off', '1/2"', '1"', '2"', '3"', '6"', '12"'])
    expect(snapGridLabel(0)).toBe('Off')
    expect(snapGridLabel(25.4)).toBe('1"')
    expect(snapGridLabel(50.8)).toBe('2"')
    expect(snapDragHint(25.4, false)).toContain('Snap: 1"')
    expect(snapDragHint(25.4, false)).toContain('Alt')
    expect(snapDragHint(25.4, true)).toContain('Free move (Alt held)')
    expect(snapDragHint(0, false)).toContain('Snap: Off')
  })

  test('exposes Snap grid selector directly on both Views and Modify ribbon tabs', () => {
    const onSet = jest.fn()
    const tabs = buildingModelRibbon(minimalRibbonCtx({ snapGrid: { mm: 25.4, set: onSet } }))

    const viewsTab = tabs.find((t) => t.id === 'views')!
    const viewsGraphics = viewsTab.groups.find((g) => g.id === 'graphics')!
    const viewsSnap = viewsGraphics.commands.find((c) => c.testId === 'ribbon-snap-grid-views')
    expect(viewsSnap).toBeDefined()
    expect(viewsSnap?.label).toBe('Snap: 1"')
    expect(viewsSnap?.children?.map((c) => c.testId)).toContain('ribbon-snap-views-Off')
    expect(viewsSnap?.children?.map((c) => c.testId)).toContain('ribbon-snap-views-2"')

    const modifyTab = tabs.find((t) => t.id === 'modify')!
    const modifyEdit = modifyTab.groups.find((g) => g.id === 'edit')!
    const modifySnap = modifyEdit.commands.find((c) => c.testId === 'ribbon-snap-grid-modify')
    expect(modifySnap).toBeDefined()
    expect(modifySnap?.label).toBe('Snap: 1"')

    const twoInch = modifySnap?.children?.find((c) => c.testId === 'ribbon-snap-modify-2"')
    twoInch?.run?.()
    expect(onSet).toHaveBeenCalledWith(50.8)
  })
})

describe('WS-7b Batch A (2): 3D vertical pipe drag preserves verticality + pipe elbow insertion', () => {
  function modelWithHorizontalAndVerticalPipe(): { model: ModelState; horiz: RunSegment; vert: RunSegment } {
    let m = modelWithLevel()
    m = run(m, {
      type: 'route_run',
      idPrefix: 'p',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: { shape: 'pipe', nominalMm: 50.8, material: 'copper' },
      elevationMm: 500,
      system: { id: 'sys-dcw', kind: 'domestic_cold_water', name: 'DCW' },
      points: [
        { x: 0, y: 0, elevationMm: 500 },
        { x: 2000, y: 0, elevationMm: 500 },
        { x: 2000, y: 0, elevationMm: 3000 },
      ],
    })
    const segs = Object.values(m.elements).filter((el): el is RunSegment => el.kind === 'run_segment')
    const vert = segs.find((s) => Math.abs(s.end.z - s.start.z) > 1000)!
    const horiz = segs.find((s) => Math.abs(s.end.x - s.start.x) > 1000)!
    return { model: m, horiz, vert }
  }

  test('lateral drag on a vertical pipe moves BOTH endpoints horizontally and stretches the connected horizontal branch (never V-shaped)', () => {
    const { model, horiz, vert } = modelWithHorizontalAndVerticalPipe()
    // Even if user initially grabbed near the open end ('end' grip), a lateral drag must omit grip so both ends move horizontally!
    const plan = normalizeVerticalSegmentDrag(vert, 'end', { x: 254, y: 0, z: 12 }, 25.4)
    expect(plan).not.toBeNull()
    expect(plan?.grip).toBeUndefined()
    expect(plan?.delta).toEqual({ x: 254, y: 0, z: 0 })

    const moved = run(model, {
      type: 'drag_run',
      elementId: vert.id,
      delta: plan!.delta,
    })
    const afterVert = moved.elements[vert.id] as RunSegment
    const afterHoriz = moved.elements[horiz.id] as RunSegment
    expect(isSegmentStillVertical(vert, afterVert)).toBe(true)
    expect(afterVert.start.x).toBeCloseTo(2254, 1)
    expect(afterVert.end.x).toBeCloseTo(2254, 1)
    expect(afterHoriz.end.x).toBeCloseTo(2254, 1)
  })

  test('vertical drag on a vertical pipe extends/shortens its open end along Z without skewing or lifting the horizontal branch', () => {
    const { model, horiz, vert } = modelWithHorizontalAndVerticalPipe()
    const plan = normalizeVerticalSegmentDrag(vert, undefined, { x: 10, y: 0, z: 508 }, 25.4)
    expect(plan).not.toBeNull()
    expect(plan?.grip).toBe('end')
    expect(plan?.delta).toEqual({ x: 0, y: 0, z: 508 })

    const extended = run(model, {
      type: 'drag_run',
      elementId: vert.id,
      grip: plan!.grip,
      delta: plan!.delta,
    })
    const afterVert = extended.elements[vert.id] as RunSegment
    const afterHoriz = extended.elements[horiz.id] as RunSegment
    expect(isSegmentStillVertical(vert, afterVert)).toBe(true)
    expect(afterVert.start.z).toBeCloseTo(500, 1)
    expect(afterVert.end.z).toBeCloseTo(3508, 1)
    expect(afterHoriz.end.z).toBeCloseTo(500, 1)
  })

  test('adding an elbow turn on an open pipe end succeeds via turnAtStart and Pipe run ribbon exposes Add elbow', () => {
    let m = modelWithLevel()
    m = run(m, {
      type: 'route_run',
      idPrefix: 'p1',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: { shape: 'pipe', nominalMm: 50.8, material: 'copper' },
      elevationMm: 1000,
      system: { id: 'sys-dcw', kind: 'domestic_cold_water', name: 'DCW' },
      points: [
        { x: 0, y: 0 },
        { x: 2000, y: 0 },
      ],
    })
    const seg = Object.values(m.elements).find((el): el is RunSegment => el.kind === 'run_segment')!
    const withElbow = run(m, {
      type: 'route_run',
      idPrefix: 'p2',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: { shape: 'pipe', nominalMm: 50.8, material: 'copper' },
      elevationMm: 1000,
      system: { id: 'sys-dcw', kind: 'domestic_cold_water' },
      from: { kind: 'run_end', elementId: seg.id, port: 'end' },
      turnAtStart: true,
      points: [{ x: 2000, y: 1500 }],
    })
    const elbows = Object.values(withElbow.elements).filter((el): el is RunFitting => el.kind === 'run_fitting' && el.fittingType === 'elbow')
    expect(elbows.length).toBeGreaterThanOrEqual(1)

    const onAddElbow = jest.fn()
    const tabs = buildingModelRibbon(
      minimalRibbonCtx({
        selection: { kind: 'run', domain: 'pipe', fitting: false, label: '2" DCW pipe' },
        addElbowOnRun: onAddElbow,
      }),
    )
    const pipeTab = tabs.find((t) => t.id === 'selection')!
    const runGroup = pipeTab.groups.find((g) => g.id === 'run')!
    const elbowBtn = runGroup.commands.find((c) => c.testId === 'ribbon-add-elbow')
    expect(elbowBtn).toBeDefined()
    elbowBtn?.run?.()
    expect(onAddElbow).toHaveBeenCalledTimes(1)

    // Pipe RoutePanel elbow families & routeFittings also work cleanly
    const pipeChoices = { ...DEFAULT_ROUTE, kind: 'pipe' as const }
    const pipeElbows = elbowFamiliesFor(pipeChoices)
    expect(Array.isArray(pipeElbows)).toBe(true)
    if (pipeElbows[0]) {
      expect(routeFittings({ ...pipeChoices, elbowFamily: pipeElbows[0].id }).pipe_elbow_90).toEqual({ family: pipeElbows[0].id })
    }
  })
})

describe('WS-7b Batch A (3): Duct run Create similar + visible duct routing preview', () => {
  test('Duct run contextual ribbon keeps Create similar inline (not overflowed) alongside Pipe run', () => {
    const onCS = jest.fn()
    const tabs = buildingModelRibbon(
      minimalRibbonCtx({
        selection: { kind: 'run', domain: 'duct', fitting: false, label: '3"Ø outside air duct' },
        createSimilar: onCS,
      }),
    )
    const ductTab = tabs.find((t) => t.id === 'selection')!
    expect(ductTab.label).toBe('Duct run')
    const runGroup = ductTab.groups.find((g) => g.id === 'run')!
    // Must stay <= 4 buttons so Ribbon never pushes Create similar into the "More" overflow menu!
    expect(runGroup.commands.length).toBeLessThanOrEqual(4)
    const csBtn = runGroup.commands.find((c) => c.testId === 'ribbon-create-similar')
    expect(csBtn).toBeDefined()
    expect(csBtn?.shortcut).toBe('C S')
    csBtn?.run?.()
    expect(onCS).toHaveBeenCalledTimes(1)
  })

  test('Create similar & route fallback ghost preview work cleanly for a 3"Ø outside air duct', () => {
    const oaDuct: RunSegment = {
      id: asElementId('duct-oa-1'),
      kind: 'run_segment',
      domain: 'duct',
      levelId: asElementId('lvl-2'),
      systemId: asElementId('sys-oa'),
      version: 0,
      authoredRev: {},
      start: { x: 0, y: 0, z: 3048 },
      end: { x: 2000, y: 0, z: 3048 },
      size: { shape: 'round', diameter: 76.2 },
      flow: 0,
      links: {},
      branches: [],
    }
    expect(similarStartFor(oaDuct)).toEqual({ kind: 'route', element: oaDuct })
    const choices = routeChoicesLike(oaDuct, DEFAULT_ROUTE)
    expect(typeof choices).not.toBe('string')
    if (typeof choices !== 'string') {
      expect(choices.kind).toBe('duct')
      expect(choices.shape).toBe('round')
      expect(choices.diameterIn).toBe('3')
      expect(choices.system).toBe('sys-oa')
    }

    const ghost = buildRouteFallbackGhost(
      { x: 2000, y: 0, z: 3048 },
      { x: 2600, y: 0, z: 3048 },
      'duct',
      oaDuct.size,
      (x, y, z) => [x / 1000, z / 1000, -y / 1000],
      asElementId,
    )
    expect(ghost).not.toBeNull()
    expect(ghost?.[0]?.group).toBe('duct')
    expect(ghost?.[0]?.shape).toBe('cylinder')
  })
})

describe('WS-7b Batch A (4): 3D right-click Hide element & Hide category (including civil.grading_surface)', () => {
  test('resolve3dHideElementsPatch and resolve3dHideCategoryPatch handle both standard kinds and civil.grading_surface', () => {
    const gradingEl = {
      id: asElementId('grade-1'),
      kind: 'civil.grading_surface',
      version: 0,
      authoredRev: {},
    } as unknown as BimElement
    const view: Pick<ViewElement, 'props'> = { props: { hiddenElementIds: ['other-1'] } }
    const model: Pick<ModelState, 'elements'> = { elements: { [gradingEl.id]: gradingEl } }

    const elPatch = resolve3dHideElementsPatch(view, [gradingEl.id])
    expect(elPatch.hiddenElementIds).toEqual(['other-1', 'grade-1'])
    expect(elPatch.addedCount).toBe(1)

    const catPatch = resolve3dHideCategoryPatch(model, view, gradingEl)
    expect(catPatch.categoryId).toBe('civil.grading_surface')
    expect(catPatch.label.toLowerCase()).toContain('grading surface')
    expect(catPatch.patch.categoryOverrides?.['civil.grading_surface']?.visible).toBe(false)
  })

  test('SelectionContextMenu renders Hide element and Hide category actions in 3D and invokes callbacks', () => {
    const hideEl = jest.fn()
    const hideCat = jest.fn()
    render(
      <SelectionContextMenu
        at={{ x: 100, y: 120 }}
        onClose={jest.fn()}
        selectionLabel="Grading surface"
        onCrop={jest.fn()}
        onNewView={jest.fn()}
        visibility={{
          hideElement: { label: 'Hide in this view', blocked: null, run: hideEl },
          hideCategory: { label: 'Hide category (Grading surface) in this view', blocked: null, run: hideCat },
        }}
      />,
    )
    const hideElItem = screen.getByTestId('context-hide-element-in-view')
    const hideCatItem = screen.getByTestId('context-hide-category-in-view')
    expect(hideElItem).toHaveTextContent('Hide in this view')
    expect(hideCatItem).toHaveTextContent('Hide category (Grading surface) in this view')
    fireEvent.click(hideElItem)
    expect(hideEl).toHaveBeenCalledTimes(1)
  })
})

describe('WS-7b Batch A (5): Tag hit-testing priority over rooms + default Rooms lock on sheet/enlarged MEP views', () => {
  test('prioritizePickIds strictly ranks tags and annotations ahead of foreground runs/parts and rooms/spaces', () => {
    const model: Pick<ModelState, 'elements'> = {
      elements: {
        'room-1': { id: asElementId('room-1'), kind: 'room' } as unknown as BimElement,
        'space-1': { id: asElementId('space-1'), kind: 'space' } as unknown as BimElement,
        'wall-1': { id: asElementId('wall-1'), kind: 'wall' } as unknown as BimElement,
        'pipe-1': { id: asElementId('pipe-1'), kind: 'run_segment' } as unknown as BimElement,
        'tag-1': { id: asElementId('tag-1'), kind: 'drawing_item' } as unknown as BimElement,
      },
    }
    const ordered = prioritizePickIds(model, ['room-1', 'wall-1', 'pipe-1', 'space-1', 'tag-1'])
    expect(ordered).toEqual(['tag-1', 'pipe-1', 'wall-1', 'room-1', 'space-1'])
  })

  test('shouldLockRoomsByDefault locks Select: Rooms on sheets, enlarged plans, and MEP plan views, not 3D or arch overall plans', () => {
    expect(shouldLockRoomsByDefault({ kind: 'sheet', id: 'sh-1' }, null, null)).toBe(true)
    expect(
      shouldLockRoomsByDefault(
        { kind: 'view', id: 'v-enl' },
        { viewType: 'floor_plan', name: 'Enlarged Restroom Plan', props: { scale: 24 } },
        null,
      ),
    ).toBe(true)
    expect(
      shouldLockRoomsByDefault(
        { kind: 'view', id: 'v-plumb' },
        { viewType: 'floor_plan', name: 'Level 1 Plumbing', props: { scale: 48, discipline: 'plumbing' } },
        null,
      ),
    ).toBe(true)
    expect(shouldLockRoomsByDefault({ kind: 'model', mode: '3d' }, null, null)).toBe(false)
    expect(
      shouldLockRoomsByDefault(
        { kind: 'view', id: 'v-arch' },
        { viewType: 'floor_plan', name: 'Level 1 Architectural', props: { scale: 96, discipline: 'architecture' } },
        null,
      ),
    ).toBe(false)
  })
})

describe('WS-7b Batch A (6): Consolidated per-category hidden-line controls, T text shortcut, and full local add-ons list', () => {
  test('ViewPropertiesPanel renders consolidated per-category hidden-line controls and submits hiddenLineCategories patches', async () => {
    const model = modelWithLevel()
    const view: ViewElement = {
      id: asElementId('v-plan-1'),
      kind: 'view',
      name: 'Plumbing Plan',
      viewType: 'floor_plan',
      version: 0,
      authoredRev: {},
      cropMin: { x: 0, y: 0 },
      cropMax: { x: 10000, y: 10000 },
      props: { visualStyle: 'hidden_line', showHiddenLines: false, hiddenLineCategories: ['pipe'] },
    }
    const submit = jest.fn(() => null)
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <ViewPropertiesPanel
            elements={{ ...model.elements, [view.id]: view }}
            view={view}
            canEdit
            blockedReason=""
            submit={submit}
            display="drawing"
            onDisplay={jest.fn()}
            onRename={jest.fn()}
            references={[]}
          />
        </TooltipProvider>
      </EditorHostProvider>,
    )
    expect(screen.getByTestId('vp-hidden-lines-by-category')).toBeInTheDocument()
    const ductCheckbox = screen.getByTestId('vp-hidden-cat-duct')
    fireEvent.click(ductCheckbox)
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'set_view_properties',
          viewId: view.id,
          props: expect.objectContaining({ hiddenLineCategories: expect.arrayContaining(['pipe', 'duct']) }),
        }),
        expect.any(String),
      ),
    )
  })

  test('Annotate › Text › Text displays the T keyboard shortcut', () => {
    const tabs = buildingModelRibbon(minimalRibbonCtx({ drawingOpen: 'sheet' }))
    const annotate = tabs.find((t) => t.id === 'annotate')!
    const textGroup = annotate.groups.find((g) => g.id === 'text')!
    const textCmd = textGroup.commands.find((c) => c.id === 'draw-text')
    expect(textCmd?.shortcut).toBe('T')
  })

  test('AddonsPreview displays ALL installed first-party add-ons available on the local server', async () => {
    const model = modelWithLevel()
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <AddonsPreview
            model={model}
            canEdit
            blockedReason=""
            submit={jest.fn(() => null)}
            onClose={jest.fn()}
            packs={[]}
            loadDisciplineRows={async () => ({ registered: [], firm: [] })}
          />
        </TooltipProvider>
      </EditorHostProvider>,
    )
    expect(screen.getByTestId('addons-first-party-section')).toBeInTheDocument()
    expect(FIRST_PARTY_ADDONS.length).toBeGreaterThanOrEqual(5)
    for (const pack of FIRST_PARTY_ADDONS) {
      expect(screen.getByTestId(`addon-row-${pack.manifest.id}`)).toBeInTheDocument()
    }
    await waitFor(() => expect(screen.getByTestId('addons-preview-dialog')).toBeInTheDocument())
  })
})
