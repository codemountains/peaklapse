import { afterEach, describe, expect, it } from 'vitest'
import { jstTime } from '../src/components/clock'
import { useSimulation } from '../src/stores/simulation'
import { preset } from '../src/weather'

const state = useSimulation.getState

afterEach(() => useSimulation.setState(useSimulation.getInitialState(), true))

describe('JST シミュレーション時計', () => {
  it('深夜をまたぐ再生で日本のカレンダーを進める', () => {
    useSimulation.setState({ date: '2028-02-28', minutes: 1439, playing: true })
    state().advance(2)
    expect(state()).toMatchObject({ date: '2028-02-29', minutes: 1, playing: true })
    expect(jstTime(state().minutes)).toBe('00:01')
  })

  it('スライダーは選択日内に収めて再生を止める', () => {
    useSimulation.setState({ playing: true })
    state().setMinutes(1440)
    expect(state()).toMatchObject({ minutes: 1439, playing: false })
    expect(jstTime(state().minutes)).toBe('23:59')
    state().setMinutes(-1)
    expect(state().minutes).toBe(0)
  })
})

describe('天候と視点の操作', () => {
  it('雲底・雲頂を動かしても厚さを確保し、再選択時に元の条件に戻す', () => {
    state().setWeather('fog')
    const original = state().clouds
    state().adjustClouds({ base: 6000 })
    expect(state().clouds.top).toBe(6100)
    state().adjustClouds({ top: 100 })
    expect(state().clouds.base).toBe(0)
    state().setWeather('fog')
    expect(original).toEqual(preset('fog'))
    expect(state().clouds).toEqual(original)
  })

  it('同じ視点を選び直しても新しいカメラ移動として届く', () => {
    state().setView(1)
    const command = state().cameraCommand
    state().pointNorth()
    expect(state().cameraCommand?.action).toBe('north')
    state().setView(1)
    expect(state().cameraCommand?.action).toBe('view')
    expect(state().cameraCommand?.id).not.toBe(command?.id)
  })
})
