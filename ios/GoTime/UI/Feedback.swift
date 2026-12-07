import UIKit

/// Taps you can feel.
@MainActor
enum Haptics {
    private static let light = UIImpactFeedbackGenerator(style: .light)
    private static let soft = UIImpactFeedbackGenerator(style: .soft)
    private static let rigid = UIImpactFeedbackGenerator(style: .rigid)
    private static let notify = UINotificationFeedbackGenerator()
    private static let select = UISelectionFeedbackGenerator()

    static func tap() { light.impactOccurred(intensity: 0.6) }
    static func tick() { select.selectionChanged() }
    static func stone() { rigid.impactOccurred(intensity: 0.9) }
    static func capture() { soft.impactOccurred(intensity: 1) }
    static func refuse() { notify.notificationOccurred(.error) }
    static func good() { notify.notificationOccurred(.success) }
}
