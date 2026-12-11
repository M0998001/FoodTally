import SwiftUI
import SwiftData

@main
struct FoodTallyApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
        .modelContainer(for: [FoodEntry.self, WeightEntry.self, CustomFood.self])
    }
}
