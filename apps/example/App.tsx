import { StyleSheet, Text, View } from 'react-native'
import { createDocumentDetector } from 'rn-scanner'

const detector = createDocumentDetector()

/** Shows the version of the C++ core, read through the native module. */
export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>rn-scanner core {detector.coreVersion}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 18 },
})
