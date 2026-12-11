import Foundation
import SwiftData

enum Meal: String, CaseIterable, Identifiable, Codable {
    case breakfast, lunch, dinner, snack

    var id: String { rawValue }

    var title: String {
        switch self {
        case .breakfast: "Breakfast"
        case .lunch: "Lunch"
        case .dinner: "Dinner"
        case .snack: "Snacks"
        }
    }

    var symbol: String {
        switch self {
        case .breakfast: "sunrise"
        case .lunch: "sun.max"
        case .dinner: "moon.stars"
        case .snack: "carrot"
        }
    }

    /// A sensible default meal for the time of day.
    static func suggested(for date: Date = .now) -> Meal {
        switch Calendar.current.component(.hour, from: date) {
        case 4..<11: .breakfast
        case 11..<15: .lunch
        case 17..<22: .dinner
        default: .snack
        }
    }
}

/// One logged food. Daily totals and history are computed from these, so the
/// "today" counter starts fresh at midnight while every past day stays in the log.
@Model
final class FoodEntry {
    var timestamp: Date = Date.now
    var name: String = ""
    var detail: String?
    var mealRaw: String = Meal.snack.rawValue
    /// What was eaten, e.g. "1.5 × 1 cup (158 g)".
    var amountDescription: String = ""
    var calories: Double = 0
    var protein: Double?
    var carbs: Double?
    var fat: Double?
    var saturatedFat: Double?
    var sugar: Double?
    var fiber: Double?
    var sodium: Double?
    var cholesterol: Double?
    /// True when the user typed their own calorie number instead of using the database estimate.
    var caloriesEnteredManually: Bool = false
    var sourceRaw: String = FoodSource.custom.rawValue

    init(
        name: String,
        detail: String? = nil,
        meal: Meal,
        amountDescription: String,
        nutrients: Nutrients,
        timestamp: Date = .now,
        caloriesEnteredManually: Bool = false,
        source: FoodSource = .custom
    ) {
        self.name = name
        self.detail = detail
        self.mealRaw = meal.rawValue
        self.amountDescription = amountDescription
        self.timestamp = timestamp
        self.caloriesEnteredManually = caloriesEnteredManually
        self.sourceRaw = source.rawValue
        self.calories = nutrients.calories
        self.protein = nutrients.protein
        self.carbs = nutrients.carbs
        self.fat = nutrients.fat
        self.saturatedFat = nutrients.saturatedFat
        self.sugar = nutrients.sugar
        self.fiber = nutrients.fiber
        self.sodium = nutrients.sodium
        self.cholesterol = nutrients.cholesterol
    }

    var meal: Meal {
        get { Meal(rawValue: mealRaw) ?? .snack }
        set { mealRaw = newValue.rawValue }
    }

    var source: FoodSource {
        FoodSource(rawValue: sourceRaw) ?? .custom
    }

    var nutrients: Nutrients {
        Nutrients(
            calories: calories,
            protein: protein,
            carbs: carbs,
            fat: fat,
            saturatedFat: saturatedFat,
            sugar: sugar,
            fiber: fiber,
            sodium: sodium,
            cholesterol: cholesterol
        )
    }

    /// Lets a past entry be logged again with one tap.
    var asFoodItem: FoodItem {
        FoodItem(
            id: "recent-\(name.lowercased())|\(amountDescription)",
            name: name,
            detail: detail,
            source: .recent,
            servingName: amountDescription,
            servingGrams: nil,
            perServing: nutrients
        )
    }
}
