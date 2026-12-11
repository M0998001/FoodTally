import Foundation

/// Everything eaten on one calendar day.
struct DailyTotal: Identifiable {
    let day: Date
    let nutrients: Nutrients
    let entryCount: Int

    var id: Date { day }
    var calories: Double { nutrients.calories }

    /// Groups entries by calendar day, oldest first.
    static func group(_ entries: [FoodEntry]) -> [DailyTotal] {
        Dictionary(grouping: entries) { $0.timestamp.startOfDay }
            .map { day, items in
                DailyTotal(
                    day: day,
                    nutrients: items.reduce(Nutrients.zero) { $0 + $1.nutrients },
                    entryCount: items.count
                )
            }
            .sorted { $0.day < $1.day }
    }
}

struct TrendPoint: Identifiable {
    let date: Date
    let value: Double
    var id: Date { date }

    /// Average calories over the trailing `window` calendar days, counting only days that were logged.
    static func rollingAverage(_ totals: [DailyTotal], window: Int = 7) -> [TrendPoint] {
        totals.map { total in
            let windowStart = total.day.adding(days: -(window - 1))
            let inWindow = totals.filter { $0.day >= windowStart && $0.day <= total.day }
            let average = inWindow.map(\.calories).reduce(0, +) / Double(max(inWindow.count, 1))
            return TrendPoint(date: total.day, value: average)
        }
    }
}

enum CSVExporter {
    private static let timestampFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        return formatter
    }()

    private static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func foodLog(_ entries: [FoodEntry]) -> String {
        var lines = ["date,meal,food,amount,calories,protein_g,carbs_g,fat_g,saturated_fat_g,sugar_g,fiber_g,sodium_mg,cholesterol_mg,calories_entered_manually"]
        for entry in entries.sorted(by: { $0.timestamp < $1.timestamp }) {
            let n = entry.nutrients
            lines.append([
                timestampFormatter.string(from: entry.timestamp),
                entry.meal.title,
                field(entry.name),
                field(entry.amountDescription),
                number(n.calories),
                number(n.protein), number(n.carbs), number(n.fat), number(n.saturatedFat),
                number(n.sugar), number(n.fiber), number(n.sodium), number(n.cholesterol),
                entry.caloriesEnteredManually ? "yes" : "no",
            ].joined(separator: ","))
        }
        return lines.joined(separator: "\n") + "\n"
    }

    static func dailyTotals(_ entries: [FoodEntry], weights: [WeightEntry], unit: WeightUnit) -> String {
        let weightByDay = Dictionary(weights.map { ($0.date.startOfDay, $0.kilograms) }, uniquingKeysWith: { _, latest in latest })
        var lines = ["date,calories,protein_g,carbs_g,fat_g,sugar_g,sodium_mg,cholesterol_mg,items_logged,weight_\(unit.symbol)"]
        for total in DailyTotal.group(entries) {
            let n = total.nutrients
            lines.append([
                dayFormatter.string(from: total.day),
                number(n.calories), number(n.protein), number(n.carbs), number(n.fat),
                number(n.sugar), number(n.sodium), number(n.cholesterol),
                String(total.entryCount),
                number(weightByDay[total.day].map(unit.fromKilograms)),
            ].joined(separator: ","))
        }
        return lines.joined(separator: "\n") + "\n"
    }

    static func weights(_ weights: [WeightEntry], unit: WeightUnit) -> String {
        var lines = ["date,weight_\(unit.symbol)"]
        for weight in weights.sorted(by: { $0.date < $1.date }) {
            lines.append("\(dayFormatter.string(from: weight.date)),\(number(unit.fromKilograms(weight.kilograms)))")
        }
        return lines.joined(separator: "\n") + "\n"
    }

    static func write(_ text: String, named fileName: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
        try text.write(to: url, atomically: true, encoding: .utf8)
        return url
    }

    private static func field(_ text: String) -> String {
        guard text.contains(where: { $0 == "," || $0 == "\"" || $0.isNewline }) else { return text }
        return "\"" + text.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }

    private static func number(_ value: Double?) -> String {
        guard let value else { return "" }
        return String(format: "%.1f", value)
    }
}
