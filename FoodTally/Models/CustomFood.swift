import Foundation
import SwiftData

/// A food the user created with their own nutrition values. Shows up in search as "My Foods".
@Model
final class CustomFood {
    var uuid: UUID = UUID()
    var name: String = ""
    var servingName: String = "1 serving"
    var calories: Double = 0
    var protein: Double?
    var carbs: Double?
    var fat: Double?
    var saturatedFat: Double?
    var sugar: Double?
    var fiber: Double?
    var sodium: Double?
    var cholesterol: Double?
    var createdAt: Date = Date.now

    init(name: String, servingName: String, nutrients: Nutrients) {
        self.name = name
        self.servingName = servingName
        self.update(with: nutrients)
    }

    func update(with nutrients: Nutrients) {
        calories = nutrients.calories
        protein = nutrients.protein
        carbs = nutrients.carbs
        fat = nutrients.fat
        saturatedFat = nutrients.saturatedFat
        sugar = nutrients.sugar
        fiber = nutrients.fiber
        sodium = nutrients.sodium
        cholesterol = nutrients.cholesterol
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

    var foodItem: FoodItem {
        FoodItem(
            id: "custom-\(uuid.uuidString)",
            name: name,
            detail: nil,
            source: .custom,
            servingName: servingName,
            servingGrams: nil,
            perServing: nutrients
        )
    }
}
