import {Color, Mesh, Scene} from 'three';
import Planet3DLights, {MAX_LIGHTS} from '../../../src/lib/planet-3d-lights';

const setup = () => {
    const scene = new Scene();
    const invalidate = jest.fn();
    const lights = new Planet3DLights(scene, invalidate);
    return {scene, lights, invalidate};
};

test('default hemisphere and directional lights preserve existing appearance without consuming user slots', () => {
    const {scene, lights} = setup();
    expect(lights.ambient.isHemisphereLight).toBe(true);
    expect(lights.ambient.intensity).toBe(1.5);
    expect(lights.ambient.groundColor.getHex()).toBe(0x6a7380);
    expect(lights.light.isDirectionalLight).toBe(true);
    expect(lights.light.intensity).toBe(3);
    expect(lights.light.position.toArray()).toEqual([200, 400, 300]);
    expect(lights.ambient.parent).toBe(scene);
    expect(lights.light.parent).toBe(scene);
    expect(lights.light.target.parent).toBe(scene);
    expect(lights.lights.size).toBe(0);
    lights.clear();
    expect(lights.light.parent).toBe(scene);
    lights.dispose();
});

test('all five light types are real Three lights in a namespace independent of models', () => {
    const {scene, lights, invalidate} = setup();
    const model = new Mesh();
    model.name = '主灯';
    scene.add(model);
    const constructors = {ambient: 'AmbientLight', hemisphere: 'HemisphereLight',
        directional: 'DirectionalLight', point: 'PointLight', spot: 'SpotLight'};
    for (const [type, expected] of Object.entries(constructors)) {
        const light = lights.create(type === 'point' ? '主灯' : type, type, '#379bd6', 4);
        expect(light.type).toBe(expected);
        expect(light.parent).toBe(scene);
        expect(lights.info(type === 'point' ? '主灯' : type, 'type')).toBe(type);
        expect(lights.info(type === 'point' ? '主灯' : type, 'color')).toBe('#379bd6');
    }
    expect(scene.getObjectByName('主灯')).toBe(model);
    expect(lights.exists('主灯')).toBe(true);
    expect(lights.lights.size).toBe(5);
    expect(invalidate).toHaveBeenCalledTimes(5);
    lights.dispose();
    expect(model.parent).toBe(scene);
});

test('point and spot defaults use physical candela values suited to 100-unit editor models', () => {
    const {lights} = setup();
    const point = lights.create('点光', 'point');
    const spot = lights.create('聚光', 'spot');
    expect(point.intensity).toBe(100000);
    expect(spot.intensity).toBe(100000);
    expect(point.power).toBeCloseTo(100000 * 4 * Math.PI);
    expect(spot.power).toBeCloseTo(100000 * Math.PI);
    expect(point.position.toArray()).toEqual([0, 200, 200]);
    expect([point.distance, point.decay, spot.distance, spot.decay]).toEqual([0, 2, 0, 2]);
    expect(lights.info('聚光', 'angle')).toBeCloseTo(45);
    expect(lights.info('聚光', 'penumbra')).toBe(0.2);
    lights.create('用户指定强度', 'point', 0xffffff, 1);
    expect(lights.info('用户指定强度', 'intensity')).toBe(1);
    expect(lights.create('默认环境光', 'ambient').intensity).toBe(1);
    lights.dispose();
});

test('position, target, color and visibility edits update real scene state and invalidate it', () => {
    const {scene, lights} = setup();
    const light = lights.create('主光', 'directional');
    lights.setPosition('主光', 5, 10, 15);
    lights.setTarget('主光', -2, -3, -4);
    lights.setColor('主光', new Color('#ff0099'));
    lights.setVisible('主光', false);
    scene.updateMatrixWorld(true);
    expect(light.position.toArray()).toEqual([5, 10, 15]);
    expect(light.target.position.toArray()).toEqual([-2, -3, -4]);
    expect(light.target.matrixWorld.elements.slice(12, 15)).toEqual([-2, -3, -4]);
    expect(light.target.parent).toBe(scene);
    expect(lights.info('主光', 'color')).toBe('#ff0099');
    expect(lights.info('主光', 'visible')).toBe(false);
    expect(['x', 'y', 'z'].map(property => lights.info('主光', property))).toEqual([5, 10, 15]);
    expect(['targetX', 'targetY', 'targetZ'].map(property => lights.info('主光', property))).toEqual([-2, -3, -4]);
    lights.create('点光', 'point');
    expect(() => lights.setTarget('点光', 0, 0, 0)).toThrow('照射目标');
    expect(lights.info('点光', 'targetX')).toBe(0);
    expect(lights.info('点光', 'angle')).toBe(0);
    expect(() => lights.setVisible('主光', 'false')).toThrow('显示或隐藏');
    lights.dispose();
});

test('coordinates and intensity clamp finite inputs and reject nonfinite changes atomically', () => {
    const {lights} = setup();
    const light = lights.create('主光', 'point');
    lights.setPosition('主光', 2e6, -2e6, 0);
    expect(light.position.toArray()).toEqual([1e6, -1e6, 0]);
    expect(() => lights.setPosition('主光', 1, NaN, 3)).toThrow('有限数值');
    expect(light.position.toArray()).toEqual([1e6, -1e6, 0]);
    lights.setIntensity('主光', -5);
    expect(light.intensity).toBe(0);
    lights.setIntensity('主光', 2e9);
    expect(light.intensity).toBe(1e9);
    expect(() => lights.setIntensity('主光', Infinity)).toThrow('有限数值');
    expect(light.intensity).toBe(1e9);
    expect(() => lights.setColor('主光', 'not a color')).toThrow('颜色');
    expect(lights.info('主光', 'color')).toBe('#ffffff');
    lights.dispose();
});

test('range and spot half-angle controls enforce their type and units without partial mutation', () => {
    const {lights} = setup();
    const spot = lights.create('聚光', 'spot');
    lights.setRange('聚光', 600, 3);
    lights.setSpot('聚光', 30, 0.4);
    expect([spot.distance, spot.decay]).toEqual([600, 3]);
    expect(spot.angle).toBeCloseTo(Math.PI / 6);
    expect(spot.penumbra).toBe(0.4);
    expect(() => lights.setRange('聚光', 1, NaN)).toThrow('有限数值');
    expect([spot.distance, spot.decay]).toEqual([600, 3]);
    expect(() => lights.setSpot('聚光', 10, Infinity)).toThrow('有限数值');
    expect(spot.angle).toBeCloseTo(Math.PI / 6);
    lights.setRange('聚光', -1, 100);
    lights.setSpot('聚光', 200, -5);
    expect([spot.distance, spot.decay]).toEqual([0, 10]);
    expect(lights.info('聚光', 'angle')).toBeCloseTo(90);
    expect(spot.penumbra).toBe(0);
    lights.create('环境', 'ambient');
    lights.create('点光', 'point');
    expect(() => lights.setRange('环境', 100, 2)).toThrow('范围与衰减');
    expect(() => lights.setSpot('点光', 20, 1)).toThrow('光束角度');
    expect(() => lights.info('聚光', 'unknown')).toThrow('信息属性');
    lights.dispose();
});

test('replacement is allowed at the 32-light limit and releases the old target and shadow exactly once', () => {
    const {scene, lights} = setup();
    for (let index = 0; index < MAX_LIGHTS; index++) lights.create(`灯${index}`, 'directional');
    const previous = lights.lights.get('灯0');
    const target = previous.target;
    const shadow = jest.spyOn(previous.shadow, 'dispose');
    expect(() => lights.create('第33盏', 'point')).toThrow('32');
    expect(lights.lights.size).toBe(MAX_LIGHTS);
    const replacement = lights.create('灯0', 'point');
    expect(replacement).not.toBe(previous);
    expect(replacement.parent).toBe(scene);
    expect(previous.parent).toBeNull();
    expect(target.parent).toBeNull();
    expect(shadow).toHaveBeenCalledTimes(1);
    lights.dispose();
    expect(shadow).toHaveBeenCalledTimes(1);
});

test('failed replacement preserves the existing light, and invalid names cannot enter the registry', () => {
    const {scene, lights} = setup();
    const current = lights.create('主光', 'spot');
    expect(() => lights.create('主光', 'laser', 0xffffff, 1)).toThrow('请选择');
    expect(() => lights.create('主光', 'point', '#xyz', 1)).toThrow('颜色');
    expect(() => lights.create('主光', 'point', 0xffffff, NaN)).toThrow('有限数值');
    expect(lights.lights.get('主光')).toBe(current);
    expect(current.parent).toBe(scene);
    expect(() => lights.create('', 'point')).toThrow('名称');
    expect(() => lights.create('x'.repeat(129), 'point')).toThrow('名称');
    expect(lights.exists(null)).toBe(false);
    expect(() => lights.info('不存在', 'type')).toThrow('请先创建');
    lights.dispose();
});

test('delete and clear remove only user lights while dispose releases defaults and owned targets', () => {
    const {scene, lights, invalidate} = setup();
    const model = new Mesh();
    scene.add(model);
    const light = lights.create('用户光', 'spot');
    const target = light.target;
    const renderTarget = {dispose: jest.fn()};
    light.shadow.map = renderTarget;
    const defaultDispose = jest.spyOn(lights.light, 'dispose');
    expect(lights.delete('用户光')).toBe(true);
    expect(lights.delete('用户光')).toBe(false);
    expect(target.parent).toBeNull();
    expect(renderTarget.dispose).toHaveBeenCalledTimes(1);
    lights.create('另一个', 'directional');
    lights.clear();
    expect(lights.lights.size).toBe(0);
    expect(lights.ambient.parent).toBe(scene);
    expect(lights.light.parent).toBe(scene);
    expect(defaultDispose).not.toHaveBeenCalled();
    invalidate.mockClear();
    lights.dispose(); lights.dispose();
    expect(defaultDispose).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(lights.targets.size).toBe(0);
    expect(scene.children).toEqual([model]);
    expect(lights.exists('另一个')).toBe(false);
    expect(() => lights.create('关闭后', 'point')).toThrow('已关闭');
});
