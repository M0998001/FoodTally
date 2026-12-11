import Foundation

/// Searches USDA FoodData Central (https://fdc.nal.usda.gov), the U.S. government's food
/// composition database covering generic foods and hundreds of thousands of branded products.
struct USDAService {
    /// Shared public key. Works without sign-up but is limited (about 30 requests/hour per device).
    static let demoKey = "DEMO_KEY"

    var apiKey: String

    enum ServiceError: LocalizedError {
        case rateLimited
        case invalidKey
        case badResponse(Int)

        var errorDescription: String? {
            switch self {
            case .rateLimited:
                "Online search limit reached. Add your own free USDA API key in Settings for more searches."
            case .invalidKey:
                "The USDA API key in Settings wasn't accepted. Check it or clear it to use the demo key."
            case .badResponse(let code):
                "The USDA server returned an error (\(code)). Try again later."
            }
        }
    }

    func search(_ query: String, pageSize: Int = 30) async throws -> [FoodItem] {
        var components = URLComponents(string: "https://api.nal.usda.gov/fdc/v1/foods/search")!
        let key = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        components.queryItems = [URLQueryItem(name: "api_key", value: key.isEmpty ? Self.demoKey : key)]

        var request = URLRequest(url: components.url!)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(
            SearchRequest(
                query: query,
                dataType: ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"],
                pageSize: pageSize
            )
        )

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ServiceError.badResponse(0) }
        switch http.statusCode {
        case 200: break
        case 429: throw ServiceError.rateLimited
        case 401, 403: throw ServiceError.invalidKey
        default: throw ServiceError.badResponse(http.statusCode)
        }

        let decoded = try JSONDecoder().decode(SearchResponse.self, from: data)
        let converted = decoded.foods.compactMap { food in
            Self.makeItem(from: food).map { (item: $0, isBranded: food.dataType == "Branded") }
        }
        // Show generic foods ("Apple, raw") before branded products.
        return converted.filter { !$0.isBranded }.map { $0.item } + converted.filter { $0.isBranded }.map { $0.item }
    }

    // MARK: - Conversion

    private enum NutrientID {
        static let energyKcal = 1008
        static let energyAtwaterGeneral = 2047
        static let energyAtwaterSpecific = 2048
        static let protein = 1003
        static let fat = 1004
        static let carbs = 1005
        static let fiber = 1079
        static let sugarTotal = 2000
        static let sugarNLEA = 1063
        static let sodium = 1093
        static let cholesterol = 1253
        static let saturatedFat = 1258
    }

    private static func makeItem(from food: Food) -> FoodItem? {
        var values: [Int: Double] = [:]
        var calories: Double?

        for nutrient in food.foodNutrients ?? [] {
            guard let id = nutrient.nutrientId, let value = nutrient.value else { continue }
            let energyIDs = [NutrientID.energyKcal, NutrientID.energyAtwaterGeneral, NutrientID.energyAtwaterSpecific]
            if energyIDs.contains(id) {
                // Only accept kcal (some records also list kJ). Prefer the standard energy value.
                if (nutrient.unitName ?? "").uppercased() == "KCAL", calories == nil || id == NutrientID.energyKcal {
                    calories = value
                }
            } else {
                values[id] = value
            }
        }
        guard let calories else { return nil }

        // Search results report nutrients per 100 g (or 100 ml).
        let per100g = Nutrients(
            calories: calories,
            protein: values[NutrientID.protein],
            carbs: values[NutrientID.carbs],
            fat: values[NutrientID.fat],
            saturatedFat: values[NutrientID.saturatedFat],
            sugar: values[NutrientID.sugarTotal] ?? values[NutrientID.sugarNLEA],
            fiber: values[NutrientID.fiber],
            sodium: values[NutrientID.sodium],
            cholesterol: values[NutrientID.cholesterol]
        )

        var servingName = "100 g"
        var servingGrams = 100.0
        if let size = food.servingSize, size > 0,
           let unit = food.servingSizeUnit?.lowercased(),
           ["g", "grm", "gm", "ml", "mlt"].contains(unit) {
            servingGrams = size
            let household = food.householdServingFullText?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            servingName = household.isEmpty ? "\(size.amountString()) \(unit.hasPrefix("m") ? "ml" : "g")" : household
        }

        let isBranded = food.dataType == "Branded"
        let brand = (food.brandName ?? food.brandOwner).map(tidyCase)
        let detail = isBranded ? (brand ?? "Branded product") : "Generic (USDA)"

        return FoodItem(
            id: "usda-\(food.fdcId)",
            name: tidyCase(food.description),
            detail: detail,
            source: .usda,
            servingName: servingName,
            servingGrams: servingGrams,
            perServing: per100g.scaled(by: servingGrams / 100)
        )
    }

    /// Many branded USDA names are ALL CAPS; make them easier to read.
    private static func tidyCase(_ text: String) -> String {
        text == text.uppercased() ? text.capitalized : text
    }

    // MARK: - API types

    private struct SearchRequest: Encodable {
        let query: String
        let dataType: [String]
        let pageSize: Int
    }

    private struct SearchResponse: Decodable {
        let foods: [Food]
    }

    private struct Food: Decodable {
        let fdcId: Int
        let description: String
        let dataType: String?
        let brandOwner: String?
        let brandName: String?
        let servingSize: Double?
        let servingSizeUnit: String?
        let householdServingFullText: String?
        let foodNutrients: [FoodNutrient]?
    }

    private struct FoodNutrient: Decodable {
        let nutrientId: Int?
        let unitName: String?
        let value: Double?
    }
}
