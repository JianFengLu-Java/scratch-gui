import {PlayerRealtimeState} from '../../../src/lib/planet-player-state';

test('coalesces loop writes, retries the latest values under backpressure and cancels on exit', () => {
    jest.useFakeTimers();
    const send = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const state = new PlayerRealtimeState(send);
    try {
        for (let x = 0; x < 200; x++) state.publish({x, y: 10});
        jest.advanceTimersByTime(100);
        expect(send.mock.calls).toEqual([[{x: 199, y: 10}]]);
        state.publish({x: 210});
        jest.advanceTimersByTime(100);
        expect(send.mock.calls[1]).toEqual([{x: 210, y: 10}]);
        state.publish({x: 210});
        jest.advanceTimersByTime(200);
        expect(send).toHaveBeenCalledTimes(2);
        state.publish({x: 300});
        state.reset();
        jest.advanceTimersByTime(200);
        expect(send).toHaveBeenCalledTimes(2);
    } finally {
        jest.useRealTimers();
    }
});

test('interpolates from the displayed position under uneven arrivals and holds the last sample', () => {
    const state = new PlayerRealtimeState(() => true);
    const read = (key, time) => state.read('a', key, true, time);
    state.receive('a', {x: 0, 方向: 170, 动作: '走'}, 0);
    state.receive('a', {x: 100, 方向: -170, 动作: '跳'}, 140);
    expect(read('x', 190)).toBe(50);
    expect(read('方向', 190)).toBe(180);
    expect(read('动作', 190)).toBe('跳');
    state.receive('a', {x: 60}, 190);
    expect(read('x', 190)).toBe(50);
    expect(read('x', 240)).toBe(55);
    expect(read('x', 800)).toBe(60);
    expect(state.read('b', 'x', false)).toBe('');
});
