import SwiftUI
import SwiftData
import Charts

/// Every past day's calorie total, with a chart and a tappable day-by-day log.
struct HistoryView: View {
    @State private var range: TimeRange = .month

    var body: some View {
        NavigationStack {
            HistoryContent(range: $range)
                .id(range)
                .navigationTitle("History")
                .navigationDestination(for: Date.self) { day in
                    DayLogView(day: day)
                        .navigationTitle(day.dayTitle)
                        .navigationBarTitleDisplayMode(.inline)
                }
        }
    }
}

private struct HistoryContent: View {
    @Binding var range: TimeRange
    @Query private var entries: [FoodEntry]
    @AppStorage(SettingsKey.dailyCalorieGoal) private var goal = 2000

    init(range: Binding<TimeRange>) {
        _range = range
        let start = range.wrappedValue.startDate()
        _entries = Query(filter: #Predicate<FoodEntry> { $0.timestamp >= start }, sort: \FoodEntry.timestamp)
    }

    var body: some View {
        let totals = DailyTotal.group(entries)
        List {
            Section {
                Picker("Range", selection: $range) {
                    ForEach(TimeRange.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)

                if totals.isEmpty {
                    ContentUnavailableView(
                        "No history yet",
                        systemImage: "calendar",
                        description: Text("Days you log food will appear here.")
                    )
                } else {
                    CaloriesBarChart(totals: totals, goal: Double(goal))
                        .padding(.vertical, 8)
                    stats(for: totals)
                }
            }

            if !totals.isEmpty {
                Section("Daily log") {
                    ForEach(Array(totals.reversed())) { total in
                        NavigationLink(value: total.day) {
                            DayTotalRow(total: total, goal: Double(goal))
                        }
                    }
                }
            }
        }
    }

    private func stats(for totals: [DailyTotal]) -> some View {
        let calories = totals.map(\.calories)
        let average = calories.reduce(0, +) / Double(totals.count)
        let atOrUnder = totals.filter { $0.calories <= Double(goal) }.count
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 12) {
            StatTile("Daily average", "\(average.kcalString) kcal")
            StatTile("Days logged", "\(totals.count)")
            StatTile("At or under goal", "\(atOrUnder) of \(totals.count) days")
            StatTile("Highest day", "\((calories.max() ?? 0).kcalString) kcal")
        }
        .padding(.vertical, 4)
    }
}

struct CaloriesBarChart: View {
    let totals: [DailyTotal]
    let goal: Double

    var body: some View {
        Chart {
            ForEach(totals) { total in
                BarMark(
                    x: .value("Day", total.day, unit: .day),
                    y: .value("Calories", total.calories)
                )
                .foregroundStyle(total.calories > goal ? Color.orange.gradient : Color.accentColor.gradient)
            }
            RuleMark(y: .value("Calories", goal))
                .foregroundStyle(Color.secondary)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [5, 4]))
                .annotation(position: .top, alignment: .leading) {
                    Text("Goal")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
        }
        .frame(height: 220)
    }
}

private struct DayTotalRow: View {
    let total: DailyTotal
    let goal: Double

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(total.day.dayTitle)
                Text("\(total.entryCount) item\(total.entryCount == 1 ? "" : "s")")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Text("\(total.calories.kcalString) kcal")
                .monospacedDigit()
                .foregroundStyle(total.calories > goal ? Color.orange : Color.primary)
        }
    }
}
