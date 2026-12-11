import Foundation

/// Keys for values stored with @AppStorage.
enum SettingsKey {
    static let dailyCalorieGoal = "dailyCalorieGoal"
    static let weightUnit = "weightUnit"
    static let trackWeight = "trackWeight"
    static let usdaAPIKey = "usdaAPIKey"
    static let onlineSearchEnabled = "onlineSearchEnabled"
}

enum WeightUnit: String, CaseIterable, Identifiable {
    case pounds = "lb"
    case kilograms = "kg"

    var id: String { rawValue }
    var symbol: String { rawValue }
    var label: String { self == .pounds ? "Pounds (lb)" : "Kilograms (kg)" }

    private static let kilogramsPerPound = 0.45359237

    func fromKilograms(_ kilograms: Double) -> Double {
        self == .pounds ? kilograms / Self.kilogramsPerPound : kilograms
    }

    func toKilograms(_ value: Double) -> Double {
        self == .pounds ? value * Self.kilogramsPerPound : value
    }
}

enum TimeRange: String, CaseIterable, Identifiable {
    case week = "7D"
    case month = "30D"
    case quarter = "90D"
    case year = "1Y"
    case all = "All"

    var id: String { rawValue }

    var dayCount: Int? {
        switch self {
        case .week: 7
        case .month: 30
        case .quarter: 90
        case .year: 365
        case .all: nil
        }
    }

    func startDate(relativeTo now: Date = .now) -> Date {
        guard let dayCount else { return .distantPast }
        return now.startOfDay.adding(days: -(dayCount - 1))
    }
}
