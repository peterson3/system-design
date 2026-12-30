import './styles/main.css';
import { removeComponent, removeEdge, select, setAuto } from './design.js';
import { emit, state } from './state.js';
import { analysisActions, cancelJoin, closePicker, initAnalysis, openAnalysis } from './ui/analysis.js';
import { appearanceActions, closeAppearance, initAppearance } from './ui/appearance.js';
import { fit, initCanvas, zoomBy, zoomReset } from './ui/canvas.js';
import { initFind } from './ui/find.js';
import { insightActions } from './ui/insights.js';
import { historyActions, initHistory } from './ui/history.js';
import { groupActions, initGroups, toggleGroup } from './ui/groups.js';
import { bookActions } from './ui/books.js';
import { closeLabMenu, closeReport, initLab, labActions } from './ui/lab.js';
import { clearDesign, closeLibrary, exportJSON, importJSON, initLibrary, openLibrary, saveDesign } from './ui/library.js';
import { applyEstimate, initMetrics } from './ui/metrics.js';
import { initLive } from './ui/live.js';
import { initPanel } from './ui/panel.js';
import { initRecommendations } from './ui/recommendations.js';
import { initRequests } from './ui/requests.js';
import { initSidebar } from './ui/sidebar.js';
import { initSimulation, toggleSim, triggerBurst } from './ui/simulation.js';
import { studyActions } from './ui/studies.js';
import { closeExport, exportActions } from './export/modal.js';

// Todo botão do HTML usa data-action="nome".
const actions = {
  toggleSim, burst: triggerBurst, clear: clearDesign,
  zoomIn: () => zoomBy(1.2), zoomOut: () => zoomBy(1 / 1.2), zoomReset, fit,
  toggleAuto: () => setAuto(!state.auto), useEstimate: applyEstimate,
  openLibrary: () => { cancelJoin(); openLibrary(); }, closeLibrary, saveDesign, exportJSON, importJSON,
  ...appearanceActions, ...exportActions, ...analysisActions, ...groupActions, ...labActions, ...studyActions, ...insightActions, ...bookActions, ...historyActions,
};

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (btn) actions[btn.dataset.action](btn);
  else if (e.target.dataset.overlay) actions[e.target.dataset.overlay]();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeLibrary(); closePicker(); closeExport(); closeReport(); closeAppearance(); closeLabMenu(); select(null); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected && !e.target.closest('input, select, textarea')) {
    const { kind, id } = state.selected;
    kind === 'comp' ? removeComponent(id) : removeEdge(id);
  }
});

initAppearance();
initCanvas({ onExpand: toggleGroup });
initSidebar();
initPanel();
initMetrics();
initRecommendations();
initSimulation();
initRequests();
initLibrary({ onAnalysis: openAnalysis });
initAnalysis();
initGroups();
initLab();
initFind();
emit('graph');
initHistory();
initLive();
