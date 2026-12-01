import {AmbientLight, Color, DirectionalLight, HemisphereLight, MathUtils, PointLight, SpotLight} from 'three';

export const MAX_LIGHTS = 32;
const MAX_COORDINATE = 1000000;
const MAX_INTENSITY = 1000000000;
const types = ['ambient', 'hemisphere', 'directional', 'point', 'spot'];
const lightName = value => {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 128) throw new Error('光源名称应为 1～128 个字符');
    return name;
};
const numeric = (value, min, max, label) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label}必须为有限数值`);
    return MathUtils.clamp(number, min, max);
};
const rgb = value => {
    if (value && value.isColor) {
        if ([value.r, value.g, value.b].every(Number.isFinite)) return value.clone();
    } else if ((Number.isInteger(value) && value >= 0 && value <= 0xffffff) ||
        (typeof value === 'string' && /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(value))) {
        return new Color(value);
    }
    throw new Error('光源颜色应为十六进制颜色');
};
const coordinates = (x, y, z) => [x, y, z].map(value =>
    numeric(value, -MAX_COORDINATE, MAX_COORDINATE, '光源坐标'));

// Defaults retain the original editor appearance. User lights are a separate
// namespace and never enter the scene's model/object registry.
export default class Planet3DLights {
    constructor (scene, invalidate = () => {}) {
        this.scene = scene;
        this.invalidate = invalidate;
        this.lights = new Map();
        this.targets = new Map();
        this.released = new WeakSet();
        this.disposed = false;
        this.ambient = new HemisphereLight(0xffffff, 0x6a7380, 1.5);
        this.ambient.name = 'planet3d:default:ambient';
        this.light = new DirectionalLight(0xffffff, 3);
        this.light.name = 'planet3d:default:directional';
        this.light.position.set(200, 400, 300);
        this.attach(this.ambient);
        this.attach(this.light);
    }

    active () {
        if (this.disposed) throw new Error('3D 光照已关闭，请重新创建场景');
    }

    attach (light) {
        this.scene.add(light);
        if (light.target) {
            light.target.name = `${light.name}:target`;
            this.targets.set(light, light.target);
            this.scene.add(light.target);
        }
    }

    release (light) {
        if (!light || this.released.has(light)) return;
        this.released.add(light);
        light.removeFromParent();
        const target = this.targets.get(light);
        if (target) {
            target.removeFromParent();
            this.targets.delete(light);
        }
        // Directional/point/spot dispose their own shadow render targets.
        if (light.dispose) light.dispose();
    }

    get (name) {
        this.active();
        name = lightName(name);
        const light = this.lights.get(name);
        if (!light) throw new Error(`找不到光源「${name}」，请先创建`);
        return light;
    }

    create (name, type = 'point', color = 0xffffff, intensity) {
        this.active();
        name = lightName(name);
        type = typeof type === 'string' ? type.toLowerCase() : '';
        if (!types.includes(type)) throw new Error('请选择环境光、半球光、平行光、点光源或聚光灯');
        if (!this.lights.has(name) && this.lights.size >= MAX_LIGHTS) {
            throw new Error(`一个场景最多创建 ${MAX_LIGHTS} 个用户光源`);
        }
        const lightColor = rgb(color);
        // The editor's primitives span about 100 world units. A physical point
        // light needs 100k cd at a 200–300 unit distance to be visibly useful.
        const fallback = type === 'point' || type === 'spot' ? 100000 : 1;
        const strength = numeric(typeof intensity === 'undefined' ? fallback : intensity,
            0, MAX_INTENSITY, '光照强度');
        let light;
        if (type === 'ambient') light = new AmbientLight(lightColor, strength);
        else if (type === 'hemisphere') light = new HemisphereLight(lightColor, 0x6a7380, strength);
        else if (type === 'directional') light = new DirectionalLight(lightColor, strength);
        else if (type === 'point') light = new PointLight(lightColor, strength, 0, 2);
        else light = new SpotLight(lightColor, strength, 0, MathUtils.degToRad(45), 0.2, 2);
        light.name = `planet3d:light:${name}`;
        light.userData.planet3dName = name;
        light.userData.planet3dLightType = type;
        if (type === 'directional') light.position.set(200, 400, 300);
        else if (type === 'point' || type === 'spot') light.position.set(0, 200, 200);
        const previous = this.lights.get(name);
        this.attach(light);
        this.lights.set(name, light);
        this.release(previous);
        this.invalidate();
        return light;
    }

    delete (name) {
        this.active();
        name = lightName(name);
        const light = this.lights.get(name);
        if (!light) return false;
        this.lights.delete(name);
        this.release(light);
        this.invalidate();
        return true;
    }

    clear () {
        this.active();
        if (!this.lights.size) return;
        for (const light of this.lights.values()) this.release(light);
        this.lights.clear();
        this.invalidate();
    }

    exists (name) {
        if (this.disposed) return false;
        try {
            return this.lights.has(lightName(name));
        } catch (error) {
            return false;
        }
    }

    setPosition (name, x, y, z) {
        const light = this.get(name);
        const values = coordinates(x, y, z);
        light.position.set(...values);
        this.invalidate();
    }

    setTarget (name, x, y, z) {
        const light = this.get(name);
        const target = this.targets.get(light);
        if (!target) throw new Error('只有平行光和聚光灯支持照射目标');
        const values = coordinates(x, y, z);
        light.target = target;
        target.position.set(...values);
        this.invalidate();
    }

    setColor (name, color) {
        const light = this.get(name);
        light.color.copy(rgb(color));
        this.invalidate();
    }

    setIntensity (name, value) {
        const light = this.get(name);
        light.intensity = numeric(value, 0, MAX_INTENSITY, '光照强度');
        this.invalidate();
    }

    setRange (name, distance, decay) {
        const light = this.get(name);
        if (!light.isPointLight && !light.isSpotLight) throw new Error('只有点光源和聚光灯支持范围与衰减');
        const range = numeric(distance, 0, MAX_COORDINATE, '光照范围');
        const attenuation = numeric(decay, 0, 10, '光照衰减');
        light.distance = range;
        light.decay = attenuation;
        this.invalidate();
    }

    setSpot (name, angle, penumbra) {
        const light = this.get(name);
        if (!light.isSpotLight) throw new Error('只有聚光灯支持光束角度与柔和度');
        const cone = numeric(angle, 1, 90, '聚光半角');
        const softness = numeric(penumbra, 0, 1, '聚光柔和度');
        light.angle = MathUtils.degToRad(cone);
        light.penumbra = softness;
        this.invalidate();
    }

    setVisible (name, visible) {
        const light = this.get(name);
        if (typeof visible !== 'boolean') throw new Error('请选择显示或隐藏光源');
        light.visible = visible;
        this.invalidate();
    }

    info (name, property) {
        const light = this.get(name);
        if (property === 'type') return light.userData.planet3dLightType;
        if (property === 'color') return `#${light.color.getHexString()}`;
        if (property === 'visible') return light.visible;
        if (property === 'intensity') return light.intensity;
        if (['x', 'y', 'z'].includes(property)) return light.position[property];
        if (['targetX', 'targetY', 'targetZ'].includes(property)) {
            const target = this.targets.get(light);
            return target ? target.position[property.slice(-1).toLowerCase()] : 0;
        }
        if (property === 'angle') return light.isSpotLight ? MathUtils.radToDeg(light.angle) : 0;
        if (['distance', 'decay', 'penumbra'].includes(property)) return light[property] || 0;
        throw new Error('请选择光源信息属性');
    }

    dispose () {
        if (this.disposed) return;
        for (const light of this.lights.values()) this.release(light);
        this.lights.clear();
        this.release(this.ambient);
        this.release(this.light);
        this.disposed = true;
        this.invalidate();
    }
}
