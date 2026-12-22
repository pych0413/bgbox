// ============================================================
// components/index.js — every shared component in one import, and the
// `components` bundle the shell hands to game UIs as api.components.
// ============================================================

import { dieFace } from '../dom.js?v=20261222200537';
import { Cover, closeAllCovers } from './Cover.js?v=20261222200537';
import { RoleCard, teamStyle } from './RoleCard.js?v=20261222200537';
import { DiceCup } from './DiceCup.js?v=20261222200537';
import { PlayerPicker } from './PlayerPicker.js?v=20261222200537';
import { VotePanel } from './VotePanel.js?v=20261222200537';
import { Timer } from './Timer.js?v=20261222200537';
import { Canvas } from './Canvas.js?v=20261222200537';
import { RulesSheet } from './RulesSheet.js?v=20261222200537';
import { NarratorBar } from './NarratorBar.js?v=20261222200537';
import { PassGate } from './PassGate.js?v=20261222200537';
import { SeatEditor } from './SeatEditor.js?v=20261222200537';
import { Scoreboard } from './Scoreboard.js?v=20261222200537';
import { ConfigForm } from './ConfigForm.js?v=20261222200537';
import { RecentFold } from './RecentFold.js?v=20261222200537';

export {
  Cover, closeAllCovers, RoleCard, teamStyle, DiceCup, PlayerPicker, VotePanel, Timer, Canvas,
  RulesSheet, NarratorBar, PassGate, SeatEditor, Scoreboard, ConfigForm, RecentFold, dieFace,
};

/** What game UIs receive as api.components (§15.8). */
export const components = Object.freeze({
  Cover, RoleCard, DiceCup, PlayerPicker, VotePanel, Timer, Canvas, RecentFold, dieFace,
});
