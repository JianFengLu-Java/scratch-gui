import {Box3, Euler, MathUtils, Spherical, Vector3} from 'three';

const MIN_DISTANCE = 1;
const MAX_DISTANCE = 1000000;
const MAX_FAR = 1000000000;
const MIN_POLAR = MathUtils.degToRad(1);
const MAX_POLAR = Math.PI - MIN_POLAR;
const MAX_PITCH = MathUtils.degToRad(89);
const number = value => {
    const result = Number(value);
    return Number.isFinite(result) ? MathUtils.clamp(result, -MAX_DISTANCE, MAX_DISTANCE) : 0;
};

// The Three canvas is offscreen. Bind gestures only to Scratch's actual stage
// canvas so editing blocks, controls and ordinary pages retain their own input.
export default class Planet3DCamera {
    constructor (camera, options = {}) {
        this.camera = camera;
        this.getElement = options.getElement || (() => options.element || null);
        this.invalidate = options.invalidate || (() => {});
        const target = options.target || {x: 0, y: 0, z: 0};
        this.target = new Vector3(number(target.x), number(target.y), number(target.z));
        this.mode = 'off';
        this.element = null;
        this.drag = null;
        this.disposed = false;
        this.listeners = {
            pointerdown: event => this.pointerDown(event),
            pointermove: event => this.pointerMove(event),
            pointerup: event => this.pointerEnd(event),
            pointercancel: event => this.pointerEnd(event),
            lostpointercapture: event => this.pointerEnd(event),
            // Scratch's stage also binds legacy mouse/touch starts. Keep those
            // from starting sprite drags while the camera owns this canvas.
            mousedown: event => this.consume(event),
            touchstart: event => this.consume(event),
            wheel: event => this.wheel(event),
            contextmenu: event => this.consume(event)
        };
        this.blur = () => this.endDrag();
    }

    changed () {
        if (!this.disposed) this.invalidate();
    }

    translate (delta) {
        this.camera.position.add(delta);
        this.target.add(delta);
        this.changed();
    }

    move (direction, distance) {
        const delta = new Vector3();
        switch (direction) {
        case 'forward': this.camera.getWorldDirection(delta); break;
        case 'backward': this.camera.getWorldDirection(delta).negate(); break;
        case 'left': delta.set(-1, 0, 0).applyQuaternion(this.camera.quaternion); break;
        case 'right': delta.set(1, 0, 0).applyQuaternion(this.camera.quaternion); break;
        case 'up': delta.set(0, 1, 0).applyQuaternion(this.camera.quaternion); break;
        case 'down': delta.set(0, -1, 0).applyQuaternion(this.camera.quaternion); break;
        default: throw new Error('请选择前进、后退、左移、右移、上移或下移');
        }
        this.translate(delta.normalize().multiplyScalar(number(distance)));
    }

    setPosition (x, y, z) {
        this.translate(new Vector3(number(x), number(y), number(z)).sub(this.camera.position));
    }

    setTarget (x, y, z) {
        this.target.set(number(x), number(y), number(z));
        if (this.target.distanceToSquared(this.camera.position) < MIN_DISTANCE * MIN_DISTANCE) {
            this.target.copy(this.camera.position).add(this.camera.getWorldDirection(new Vector3()));
        }
        this.camera.lookAt(this.target);
        this.changed();
    }

    lookAt (x, y, z) {
        this.setTarget(x, y, z);
    }

    rotate (yawDegrees, pitchDegrees) {
        const distance = Math.max(MIN_DISTANCE, this.camera.position.distanceTo(this.target));
        const rotation = new Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
        rotation.y -= MathUtils.degToRad(number(yawDegrees));
        rotation.x = MathUtils.clamp(rotation.x + MathUtils.degToRad(number(pitchDegrees)), -MAX_PITCH, MAX_PITCH);
        this.camera.quaternion.setFromEuler(rotation);
        this.target.copy(this.camera.position)
            .add(this.camera.getWorldDirection(new Vector3()).multiplyScalar(distance));
        this.changed();
    }

    setAngles (yawDegrees, pitchDegrees, rollDegrees = 0) {
        const distance = Math.max(MIN_DISTANCE, this.camera.position.distanceTo(this.target));
        const rotation = new Euler(
            MathUtils.clamp(MathUtils.degToRad(number(pitchDegrees)), -MAX_PITCH, MAX_PITCH),
            -MathUtils.degToRad(number(yawDegrees)),
            MathUtils.degToRad(number(rollDegrees)),
            'YXZ'
        );
        this.camera.quaternion.setFromEuler(rotation);
        this.target.copy(this.camera.position)
            .add(this.camera.getWorldDirection(new Vector3()).multiplyScalar(distance));
        this.changed();
    }

    getAngles () {
        const rotation = new Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
        const degrees = radians => {
            const value = MathUtils.radToDeg(radians);
            return Math.abs(value) < 1e-9 ? 0 : value;
        };
        return {yaw: degrees(-rotation.y), pitch: degrees(rotation.x), roll: degrees(rotation.z)};
    }

    setProjection (fov, near = this.camera.near, far = this.camera.far) {
        fov = Number(fov);
        near = Number(near);
        far = Number(far);
        if (![fov, near, far].every(Number.isFinite) || fov < 1 || fov > 179 ||
            near < 0.001 || far <= near || far > MAX_FAR) {
            throw new Error('相机视角需为 1～179 度，近裁剪面至少 0.001，远裁剪面须大于近裁剪面且不超过 10 亿');
        }
        this.camera.fov = fov;
        this.camera.near = near;
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
        this.changed();
    }

    reset () {
        this.endDrag();
        this.camera.position.set(300, 220, 420);
        this.camera.up.set(0, 1, 0);
        this.target.set(0, 0, 0);
        this.camera.lookAt(this.target);
        this.camera.zoom = 1;
        this.setProjection(45, 0.1, 100000);
    }

    focusObject (object, padding = 1.3) {
        padding = Number(padding);
        if (!object || !object.isObject3D) throw new Error('请选择已经创建的 3D 物体');
        if (!Number.isFinite(padding) || padding < 1 || padding > 10) {
            throw new Error('相机取景留白需为 1～10 倍');
        }
        object.updateWorldMatrix(true, true);
        const bounds = new Box3().setFromObject(object, true);
        if (bounds.isEmpty() || ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)) {
            throw new Error('物体没有可取景的有效几何体');
        }
        const center = bounds.getCenter(new Vector3());
        const radius = Math.max(0.5, bounds.getSize(new Vector3()).length() / 2);
        const vertical = MathUtils.degToRad(this.camera.getEffectiveFOV()) / 2;
        const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
        const distance = radius * padding / Math.sin(Math.min(vertical, horizontal));
        const far = Math.max(this.camera.far, distance + (radius * padding));
        if (!Number.isFinite(distance) || distance <= 0 || far > MAX_FAR) {
            throw new Error('物体尺寸超出相机取景范围，请先缩小物体');
        }
        // A bounding sphere around the world box fits both horizontal and
        // vertical fields of view, including rotated or nested model meshes.
        const direction = this.camera.getWorldDirection(new Vector3());
        this.target.copy(center);
        this.camera.position.copy(center).addScaledVector(direction, -distance);
        this.camera.near = Math.min(this.camera.near, Math.max(0.001, distance - (radius * padding)));
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
        this.changed();
        return {center: center.toArray(), radius, distance};
    }

    orbit (yawDegrees, pitchDegrees) {
        const offset = this.camera.position.clone().sub(this.target);
        if (offset.lengthSq() < MIN_DISTANCE * MIN_DISTANCE) {
            offset.copy(this.camera.getWorldDirection(new Vector3())).multiplyScalar(-MIN_DISTANCE);
        }
        const spherical = new Spherical().setFromVector3(offset);
        spherical.theta += MathUtils.degToRad(number(yawDegrees));
        spherical.phi = MathUtils.clamp(spherical.phi - MathUtils.degToRad(number(pitchDegrees)), MIN_POLAR, MAX_POLAR);
        this.camera.position.copy(this.target).add(new Vector3().setFromSpherical(spherical));
        this.camera.lookAt(this.target);
        this.changed();
    }

    setMouseControl (mode) {
        if (!['off', 'orbit', 'look'].includes(mode)) throw new Error('请选择关闭、环绕或视角控制');
        if (this.disposed) return;
        if (mode !== this.mode) this.detach();
        this.mode = mode;
        this.syncElement();
    }

    syncElement () {
        if (this.disposed) return;
        const next = this.mode === 'off' ? null : this.getElement();
        if (next === this.element) return;
        this.detach();
        if (!next || !next.addEventListener || !next.style) return;
        this.element = next;
        this.previous = {
            cursor: next.style.cursor,
            touchAction: next.style.touchAction,
            title: next.getAttribute('title'),
            mode: next.getAttribute('data-planet-3d-camera-mode')
        };
        next.style.cursor = 'grab';
        next.style.touchAction = 'none';
        next.setAttribute('data-planet-3d-camera-mode', this.mode);
        next.setAttribute('title', this.mode === 'orbit' ?
            '拖动环绕；右键拖动转头；Shift 或中键拖动平移；滚轮前后移动' :
            '拖动转头；Shift 或中键拖动平移；滚轮前后移动');
        Object.keys(this.listeners).forEach(type => next.addEventListener(type, this.listeners[type], {
            capture: true, passive: false
        }));
        const view = next.ownerDocument && next.ownerDocument.defaultView;
        this.view = view;
        if (view) view.addEventListener('blur', this.blur);
    }

    consume (event) {
        event.preventDefault();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
        else event.stopPropagation();
    }

    pointerDown (event) {
        if (this.drag || event.isPrimary === false || ![0, 1, 2].includes(event.button)) return;
        this.consume(event);
        this.drag = {id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            action: event.shiftKey || event.button === 1 ? 'pan' :
                event.button === 2 ? 'look' : this.mode};
        this.element.style.cursor = 'grabbing';
        if (this.element.setPointerCapture) this.element.setPointerCapture(event.pointerId);
    }

    pointerMove (event) {
        if (!this.drag || event.pointerId !== this.drag.id) return;
        this.consume(event);
        const dx = event.clientX - this.drag.x;
        const dy = event.clientY - this.drag.y;
        this.drag.x = event.clientX;
        this.drag.y = event.clientY;
        const rect = this.element.getBoundingClientRect();
        const height = Math.max(1, rect.height);
        if (this.drag.action === 'pan') {
            const distance = Math.max(MIN_DISTANCE, this.camera.position.distanceTo(this.target));
            const scale = 2 * distance * Math.tan(MathUtils.degToRad(this.camera.fov || 45) / 2) / height;
            this.translate(new Vector3(-dx * scale, dy * scale, 0).applyQuaternion(this.camera.quaternion));
        } else {
            const sensitivity = 180 / height;
            if (this.drag.action === 'orbit') this.orbit(-dx * sensitivity, dy * sensitivity);
            else this.rotate(dx * sensitivity, -dy * sensitivity);
        }
    }

    pointerEnd (event) {
        if (!this.drag || event.pointerId !== this.drag.id) return;
        this.consume(event);
        this.endDrag();
    }

    endDrag () {
        const drag = this.drag;
        this.drag = null;
        if (!this.element) return;
        this.element.style.cursor = 'grab';
        if (drag && this.element.hasPointerCapture && this.element.hasPointerCapture(drag.id)) {
            this.element.releasePointerCapture(drag.id);
        }
    }

    wheel (event) {
        this.consume(event);
        const rect = this.element.getBoundingClientRect();
        const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, rect.height) : 1;
        const pixels = MathUtils.clamp(number(event.deltaY) * units, -1000, 1000);
        const distance = Math.max(MIN_DISTANCE, this.camera.position.distanceTo(this.target));
        if (this.mode === 'orbit') {
            const radius = MathUtils.clamp(distance * Math.exp(pixels * 0.0015), MIN_DISTANCE, MAX_DISTANCE);
            const offset = this.camera.position.clone().sub(this.target);
            if (offset.lengthSq() < 1e-12) offset.copy(this.camera.getWorldDirection(new Vector3())).negate();
            this.camera.position.copy(this.target).add(offset.normalize().multiplyScalar(radius));
            this.camera.lookAt(this.target);
            this.changed();
        } else this.move('backward', pixels * Math.max(0.01, distance * 0.0015));
    }

    detach () {
        this.endDrag();
        const element = this.element;
        if (!element) return;
        Object.keys(this.listeners).forEach(type => element.removeEventListener(type, this.listeners[type], true));
        if (this.view) this.view.removeEventListener('blur', this.blur);
        element.style.cursor = this.previous.cursor;
        element.style.touchAction = this.previous.touchAction;
        for (const [attribute, value] of [['title', this.previous.title],
            ['data-planet-3d-camera-mode', this.previous.mode]]) {
            if (value === null) element.removeAttribute(attribute);
            else element.setAttribute(attribute, value);
        }
        this.element = null;
        this.view = null;
    }

    dispose () {
        if (this.disposed) return;
        this.detach();
        this.mode = 'off';
        this.disposed = true;
    }
}
