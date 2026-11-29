import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { LiveDebugScreen } from './src/LiveDebugScreen'
import { SelfTestScreen } from './src/SelfTestScreen'

const SCREENS = { selfTest: 'Self-test', live: 'Live camera' } as const
type Screen = keyof typeof SCREENS

/** The example app: the native parity self-test and the live camera debug view. */
export default function App() {
  const [screen, setScreen] = useState<Screen>('selfTest')
  return (
    <View style={styles.fill}>
      <View style={styles.tabs}>
        {(Object.keys(SCREENS) as Screen[]).map((s) => (
          <Pressable
            key={s}
            style={[styles.tab, s === screen && styles.active]}
            onPress={() => setScreen(s)}
          >
            <Text style={styles.tabText}>{SCREENS[s]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.fill}>
        {screen === 'live' ? <LiveDebugScreen /> : <SelfTestScreen />}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tabs: { flexDirection: 'row', paddingTop: 48, backgroundColor: '#202124' },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  active: { borderBottomWidth: 3, borderBottomColor: '#8ab4f8' },
  tabText: { color: 'white', fontSize: 15 },
})
