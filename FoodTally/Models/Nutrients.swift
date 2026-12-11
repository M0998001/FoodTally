import Foundation

/// A set of nutrition values. Calories are always known; everything else is optional
/// because many foods (and user-entered items) only have partial information.
/// Units: grams, except sodium and cholesterol which are milligrams.
struct Nutrients: Codable, Hashable {
    var calories: Double
    var protein: Double? = nil
    var carbs: Double? = nil
    var fat: Double? = nil
    var saturatedFat: Double? = nil
    var sugar: Double? = nil
    var fiber: Double? = nil
    var sodium: Double? = nil
    var cholesterol: Double? = nil

    static let zero = Nutrients(calories: 0)

    func scaled(by factor: Double) -> Nutrients {
        func scale(_ value: Double?) -> Double? { value.map { $0 * factor } }
        return Nutrients(
            calories: calories * factor,
            protein: scale(protein),
            carbs: scale(carbs),
            fat: scale(fat),
            saturatedFat: scale(saturatedFat),
            sugar: scale(sugar),
            fiber: scale(fiber),
            sodium: scale(sodium),
            cholesterol: scale(cholesterol)
        )
    }

    /// Adds two sets of nutrients. A nutrient stays `nil` only if it is unknown on both sides.
    static func + (lhs: Nutrients, rhs: Nutrients) -> Nutrients {
        func add(_ a: Double?, _ b: Double?) -> Double? {
            if a == nil && b == nil { return nil }
            return (a ?? 0) + (b ?? 0)
        }
        return Nutrients(
            calories: lhs.calories + rhs.calories,
            protein: add(lhs.protein, rhs.protein),
            carbs: add(lhs.carbs, rhs.carbs),
            fat: add(lhs.fat, rhs.fat),
            saturatedFat: add(lhs.saturatedFat, rhs.saturatedFat),
            sugar: add(lhs.sugar, rhs.sugar),
            fiber: add(lhs.fiber, rhs.fiber),
            sodium: add(lhs.sodium, rhs.sodium),
            cholesterol: add(lhs.cholesterol, rhs.cholesterol)
        )
    }
}

/// Describes one optional nutrient for display and data entry.
struct NutrientField: Identifiable {
    let id: String
    let name: String
    let unit: String
    let isSubItem: Bool
    let keyPath: WritableKeyPath<Nutrients, Double?>

    static let all: [NutrientField] = [
        NutrientField(id: "protein", name: "Protein", unit: "g", isSubItem: false, keyPath: \.protein),
        NutrientField(id: "carbs", name: "Carbohydrates", unit: "g", isSubItem: false, keyPath: \.carbs),
        NutrientField(id: "sugar", name: "Sugar", unit: "g", isSubItem: true, keyPath: \.sugar),
        NutrientField(id: "fiber", name: "Fiber", unit: "g", isSubItem: true, keyPath: \.fiber),
        NutrientField(id: "fat", name: "Fat", unit: "g", isSubItem: false, keyPath: \.fat),
        NutrientField(id: "saturatedFat", name: "Saturated fat", unit: "g", isSubItem: true, keyPath: \.saturatedFat),
        NutrientField(id: "sodium", name: "Sodium", unit: "mg", isSubItem: false, keyPath: \.sodium),
        NutrientField(id: "cholesterol", name: "Cholesterol", unit: "mg", isSubItem: false, keyPath: \.cholesterol),
    ]
}
