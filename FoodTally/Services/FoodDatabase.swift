import Foundation

/// The built-in offline food list (Resources/foods.json), searchable instantly with no network.
final class FoodDatabase {
    static let shared = FoodDatabase()

    let foods: [FoodItem]

    private init() {
        foods = Self.loadBundledFoods()
    }

    func search(_ query: String, limit: Int = 40) -> [FoodItem] {
        FoodSearch.rank(foods, query: query, limit: limit) { $0.name }
    }

    private struct Record: Decodable {
        let name: String
        let category: String
        let serving: String
        let grams: Double
        let kcal: Double
        let protein: Double?
        let carbs: Double?
        let fat: Double?
        let satFat: Double?
        let sugar: Double?
        let fiber: Double?
        let sodium: Double?
        let cholesterol: Double?
    }

    private static func loadBundledFoods() -> [FoodItem] {
        guard
            let url = Bundle.main.url(forResource: "foods", withExtension: "json"),
            let data = try? Data(contentsOf: url),
            let records = try? JSONDecoder().decode([Record].self, from: data)
        else {
            assertionFailure("foods.json is missing or invalid")
            return []
        }

        return records.enumerated().map { index, record in
            // The file stores values per 100 g; convert to one serving.
            let per100g = Nutrients(
                calories: record.kcal,
                protein: record.protein,
                carbs: record.carbs,
                fat: record.fat,
                saturatedFat: record.satFat,
                sugar: record.sugar,
                fiber: record.fiber,
                sodium: record.sodium,
                cholesterol: record.cholesterol
            )
            return FoodItem(
                id: "builtin-\(index)",
                name: record.name,
                detail: record.category,
                source: .builtIn,
                servingName: record.serving,
                servingGrams: record.grams,
                perServing: per100g.scaled(by: record.grams / 100)
            )
        }
    }
}

/// Simple, forgiving text matching used for every local search.
enum FoodSearch {
    static func normalize(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current).lowercased()
    }

    static func words(in text: String) -> [String] {
        normalize(text)
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
    }

    /// Very small plural stripper so "eggs" finds "egg" and "berries" finds "berry".
    static func singular(_ word: String) -> String {
        if word.count > 4 && word.hasSuffix("ies") { return String(word.dropLast(3)) + "y" }
        if word.count > 4 && ["oes", "ches", "shes", "xes"].contains(where: { word.hasSuffix($0) }) {
            return String(word.dropLast(2))
        }
        if word.count > 3 && word.hasSuffix("s") && !word.hasSuffix("ss") { return String(word.dropLast()) }
        return word
    }

    /// Lower is a better match; nil means no match. Every query word must match something.
    static func score(text: String, queryWords: [String], normalizedQuery: String) -> Int? {
        let textWords = words(in: text)
        // Compare against both the original and singular form of each word ("strawberries" / "strawberry").
        let candidates = textWords + textWords.map(singular)
        var score = 0
        for queryWord in queryWords {
            let q = singular(queryWord)
            if candidates.contains(where: { $0 == queryWord || $0 == q }) {
                continue
            } else if candidates.contains(where: { $0.hasPrefix(q) }) {
                score += 1
            } else if q.count >= 4, candidates.contains(where: { $0.contains(q) }) {
                score += 3
            } else {
                return nil
            }
        }
        let normalizedText = normalize(text)
        if normalizedText == normalizedQuery {
            score -= 10
        } else if normalizedText.hasPrefix(normalizedQuery) {
            score -= 5
        }
        if let firstWord = textWords.first, let firstQuery = queryWords.first,
           singular(firstWord) == singular(firstQuery) || firstWord.hasPrefix(firstQuery) {
            score -= 2
        }
        return score
    }

    static func rank<T>(_ items: [T], query: String, limit: Int, text: (T) -> String) -> [T] {
        let normalizedQuery = normalize(query).trimmingCharacters(in: .whitespacesAndNewlines)
        let queryWords = words(in: normalizedQuery)
        guard !queryWords.isEmpty else { return [] }

        let scored: [(item: T, score: Int, length: Int)] = items.compactMap { item in
            let itemText = text(item)
            guard let matchScore = Self.score(text: itemText, queryWords: queryWords, normalizedQuery: normalizedQuery) else {
                return nil
            }
            return (item: item, score: matchScore, length: itemText.count)
        }
        return scored
            .sorted { ($0.score, $0.length) < ($1.score, $1.length) }
            .prefix(limit)
            .map { $0.item }
    }
}
