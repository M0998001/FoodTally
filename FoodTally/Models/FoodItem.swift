import Foundation

enum FoodSource: String, Codable {
    case builtIn
    case usda
    case custom
    case recent

    var label: String {
        switch self {
        case .builtIn: "FoodTally food list"
        case .usda: "USDA FoodData Central"
        case .custom: "My food"
        case .recent: "Recently logged"
        }
    }
}

/// A food that can be logged: a search result from the built-in list, USDA, the user's
/// own foods, or a recently logged item. Not persisted directly.
struct FoodItem: Identifiable, Hashable {
    var id: String
    var name: String
    var detail: String?
    var source: FoodSource
    /// Human-readable serving, e.g. "1 medium" or "1 cup".
    var servingName: String
    /// Weight of one serving in grams, if known. Enables logging by weight.
    var servingGrams: Double?
    /// Nutrition for one serving.
    var perServing: Nutrients

    var perGram: Nutrients? {
        guard let grams = servingGrams, grams > 0 else { return nil }
        return perServing.scaled(by: 1 / grams)
    }

    /// e.g. "1 medium (118 g)"
    var servingLabel: String {
        guard let grams = servingGrams else { return servingName }
        let lower = servingName.lowercased()
        if lower.hasSuffix(" g") || lower.hasSuffix(" ml") || lower.contains(" g)") || lower.contains(" ml)") {
            return servingName
        }
        return "\(servingName) (\(grams.amountString()) g)"
    }
}
