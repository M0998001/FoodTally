import SwiftUI
import SwiftData
import Charts

/// Weight over time alongside calorie intake, so you can see how the two move together.
struct TrendsView: View {
    @State private var range: TimeRange = .quarter

    var body: some View {
        NavigationStack {
            TrendsContent(range: $range)
                .id(range)
                .navigationTitle("Progress")
        }
    }
}

private struct TrendsContent: View {
    @Binding var range: TimeRange
    @Query private var entries: [FoodEntry]
    @Query private var weights: [WeightEntry]
    @Environment(\.modelContext) private var modelContext

    @AppStorage(SettingsKey.dailyCalorieGoal) private var goal = 2000
    @AppStorage(SettingsKey.trackWeight) private var trackWeight = true
    @AppStorage(SettingsKey.weightUnit) private var unit: WeightUnit = .pounds

    @State private var showingLogWeight = false

    init(range: Binding<TimeRange>) {
        _range = range
        let start = range.wrappedValue.startDate()
        _entries = Query(filter: #Predicate<FoodEntry> { $0.timestamp >= start }, sort: \FoodEntry.timestamp)
        _weights = Query(filter: #Predicate<WeightEntry> { $0.date >= start }, sort: \WeightEntry.date)
    }

    var body: some View {
        let totals = DailyTotal.group(entries)
        let weightPoints = weights.map { TrendPoint(date: $0.date, value: unit.fromKilograms($0.kilograms)) }

        List {
            Section {
                Picker("Range", selection: $range) {
                    ForEach(TimeRange.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
            }

            if trackWeight {
                Section("Weight") {
                    if weightPoints.isEmpty {
                        Text("No weigh-ins in this period.")
                            .foregroundStyle(.secondary)
                    } else {
                        WeightChart(points: weightPoints, unit: unit)
                            .padding(.vertical, 8)
                        weightStats(weightPoints)
                    }
                    Button {
                        showingLogWeight = true
                    } label: {
                        Label("Log Weight", systemImage: "plus.circle")
                    }
                }
            } else {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Weight tracking is off")
                            .font(.headline)
                        Text("Turn it on to log your weight each day and compare it with your calorie intake.")
                            .foregroundStyle(.secondary)
                        Button("Turn On Weight Tracking") { trackWeight = true }
                            .buttonStyle(.borderedProminent)
                    }
                    .padding(.vertical, 4)
                }
            }

            Section {
                if totals.isEmpty {
                    Text("No food logged in this period.")
                        .foregroundStyle(.secondary)
                } else {
                    CalorieTrendChart(daily: totals, average: TrendPoint.rollingAverage(totals), goal: Double(goal))
                        .padding(.vertical, 8)
                    calorieStats(totals)
                }
            } header: {
                Text("Calorie intake")
            } footer: {
                if !totals.isEmpty {
                    Text("Bars are daily totals; the line is your 7-day average.")
                }
            }

            if trackWeight, let summary = summaryText(totals: totals) {
                Section("Summary") {
                    Text(summary)
                }
            }

            if trackWeight && !weights.isEmpty {
                let newestFirst = Array(weights.reversed())
                Section("Weigh-ins") {
                    ForEach(newestFirst) { weight in
                        LabeledContent(weight.date.dayTitle) {
                            Text("\(unit.fromKilograms(weight.kilograms).amountString()) \(unit.symbol)")
                                .monospacedDigit()
                        }
                    }
                    .onDelete { offsets in
                        for index in offsets { modelContext.delete(newestFirst[index]) }
                    }
                }
            }
        }
        .sheet(isPresented: $showingLogWeight) {
            WeightLogSheet(day: .now, currentKilograms: nil, allowsDateChange: true)
        }
    }

    private func weightStats(_ points: [TrendPoint]) -> some View {
        let first = points.first?.value ?? 0
        let latest = points.last?.value ?? 0
        let values = points.map(\.value)
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 12) {
            StatTile("Latest", "\(latest.amountString()) \(unit.symbol)")
            StatTile("Change", points.count > 1 ? "\((latest - first).signedString()) \(unit.symbol)" : "—")
            StatTile("Lowest", "\((values.min() ?? 0).amountString()) \(unit.symbol)")
            StatTile("Highest", "\((values.max() ?? 0).amountString()) \(unit.symbol)")
        }
        .padding(.vertical, 4)
    }

    private func calorieStats(_ totals: [DailyTotal]) -> some View {
        let average = totals.map(\.calories).reduce(0, +) / Double(totals.count)
        let difference = average - Double(goal)
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: 12) {
            StatTile("Daily average", "\(average.kcalString) kcal")
            StatTile("vs. goal", "\(difference >= 0 ? "+" : "−")\(abs(difference).kcalString) kcal/day")
        }
        .padding(.vertical, 4)
    }

    /// Plain-language comparison of weight change and calorie intake over the same days.
    private func summaryText(totals: [DailyTotal]) -> String? {
        guard weights.count >= 2, let first = weights.first, let last = weights.last else { return nil }
        let change = unit.fromKilograms(last.kilograms) - unit.fromKilograms(first.kilograms)
        let days = max(1, Calendar.current.dateComponents([.day], from: first.date, to: last.date).day ?? 1)
        let perWeek = change / Double(days) * 7

        var text = "Between \(first.date.formatted(date: .abbreviated, time: .omitted)) and \(last.date.formatted(date: .abbreviated, time: .omitted)), your weight changed by \(change.signedString()) \(unit.symbol) (about \(perWeek.signedString()) \(unit.symbol) per week)."

        let sameDays = totals.filter { $0.day >= first.date && $0.day <= last.date }
        if !sameDays.isEmpty {
            let average = sameDays.map(\.calories).reduce(0, +) / Double(sameDays.count)
            text += " Over that time you averaged \(average.kcalString) kcal a day on the \(sameDays.count) day\(sameDays.count == 1 ? "" : "s") you logged food (goal: \(goal.formatted()) kcal)."
        }
        return text
    }
}

struct WeightChart: View {
    let points: [TrendPoint]
    let unit: WeightUnit

    var body: some View {
        Chart(points) { point in
            LineMark(
                x: .value("Date", point.date, unit: .day),
                y: .value("Weight", point.value)
            )
            .interpolationMethod(.catmullRom)
            PointMark(
                x: .value("Date", point.date, unit: .day),
                y: .value("Weight", point.value)
            )
            .symbolSize(points.count > 60 ? 8 : 30)
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartYAxisLabel("\(unit.symbol)")
        .frame(height: 200)
    }
}

struct CalorieTrendChart: View {
    let daily: [DailyTotal]
    let average: [TrendPoint]
    let goal: Double

    var body: some View {
        Chart {
            ForEach(daily) { total in
                BarMark(
                    x: .value("Day", total.day, unit: .day),
                    y: .value("Calories", total.calories)
                )
                .foregroundStyle(Color.accentColor.opacity(0.3))
            }
            ForEach(average) { point in
                LineMark(
                    x: .value("Day", point.date, unit: .day),
                    y: .value("Calories", point.value)
                )
                .foregroundStyle(Color.accentColor)
                .lineStyle(StrokeStyle(lineWidth: 2.5))
                .interpolationMethod(.catmullRom)
            }
            RuleMark(y: .value("Calories", goal))
                .foregroundStyle(Color.secondary)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [5, 4]))
        }
        .frame(height: 200)
    }
}
