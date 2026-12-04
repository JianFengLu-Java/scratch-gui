/**
 * Copyright (C) 2021 Thomas Weber
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as
 * published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import './import-first';

import React from 'react';

import Interface from './render-interface.jsx';
import {assignmentEditorProps} from '../lib/planet-assignment-bridge';
import {createExtensionPreviewProps} from '../lib/planet-extension-preview';
import {isExtensionPreview} from '../lib/planet-extension-preview-mode';
import render from './app-target';

const assignmentMode = new URLSearchParams(location.search).get('assignment') === '1';
const editorProps = isExtensionPreview ? createExtensionPreviewProps() : (assignmentMode ? assignmentEditorProps : {});
render(<Interface {...editorProps} />);
