import Foundation
import SwiftData

/// One weigh-in per day. Stored in kilograms; shown in the user's chosen unit.
@Model
final class WeightEntry {
    /// Start of the day this weight belongs to.
    var date: Date = Date.now
    var kilograms: Double = 0

    init(date: Date, kilograms: Double) {
        self.date = date.startOfDay
        self.kilograms = kilograms
    }

    /// Saves a weight for a day, replacing any weight already logged that day.
    static func upsert(day: Date, kilograms: Double, in context: ModelContext) {
        let start = day.startOfDay
        let end = start.adding(days: 1)
        let descriptor = FetchDescriptor<WeightEntry>(
            predicate: #Predicate<WeightEntry> { $0.date >= start && $0.date < end }
        )
        let existing = (try? context.fetch(descriptor)) ?? []
        if let first = existing.first {
            first.kilograms = kilograms
            for duplicate in existing.dropFirst() {
                context.delete(duplicate)
            }
        } else {
            context.insert(WeightEntry(date: start, kilograms: kilograms))
        }
    }
}
