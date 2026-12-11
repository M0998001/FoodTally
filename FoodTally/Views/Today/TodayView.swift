import SwiftUI
import Combine

/// Shows the current day's log. The counter "resets" at midnight simply because the view
/// switches to the new calendar day; yesterday's entries stay in History.
struct TodayView: View {
    @State private var today = Date.now.startOfDay
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            DayLogView(day: today)
                .id(today)
                .navigationTitle("Today")
        }
        // Fires at midnight while the app is open.
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in
            refreshDay()
        }
        // Covers the app being reopened on a new day.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { refreshDay() }
        }
    }

    private func refreshDay() {
        let now = Date.now.startOfDay
        if now != today { today = now }
    }
}
