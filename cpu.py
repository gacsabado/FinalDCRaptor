import matplotlib.pyplot as plt
import pandas as pd

# 1. Dataset Setup
data = {
    'TC_Num': list(range(1, 11)),
    'Scenario': [
        "Toril District Hall to Roxas",
        "Ateneo de Davao Univ to Abreeza Mall",
        "CityMall Northtown to Ateneo de Davao",
        "Ateneo to CityGate Buhangin",
        "Ateneo to SM Lanang",
        "Vista Mall to Roxas Avenue",
        "Savemore Bangkal to Ateneo Matina",
        "City College of Davao to S&R",
        "Jollibee Puan to SM Ecoland",
        "Japanese Tunnel to S&R"
    ],
    'CSA_CPU_Time': [106.19, 94.83, 98.71, 111.36, 59.09, 68.87, 69.48, 79.42, 69.46, 88.29],
    'RAPTOR_CPU_Time': [9.44, 13.99, 1.23, 9.75, 9.97, 9.27, 4.00, 6.36, 2.94, 9.22]
}

df = pd.DataFrame(data)

# 2. Figure Setup (layout="constrained" prevents layout clipping)
fig, ax = plt.subplots(figsize=(14, 6.5), layout="constrained")

# 3. Plot Lines
ax.plot(
    df['TC_Num'], 
    df['CSA_CPU_Time'], 
    marker='o', 
    linewidth=2.5, 
    markersize=7, 
    label='CSA CPU Time (ms)', 
    color='#1f77b4'
)

ax.plot(
    df['TC_Num'], 
    df['RAPTOR_CPU_Time'], 
    marker='s', 
    linewidth=2.5, 
    markersize=7, 
    label='RAPTOR CPU Time (ms)', 
    color='#d95f02'
)

# 4. Data Point Annotations
for i, txt in enumerate(df['CSA_CPU_Time']):
    ax.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['CSA_CPU_Time'][i]), 
                textcoords="offset points", xytext=(0, 8), ha='center', fontsize=8.5, color='#1f77b4', fontweight='bold')

for i, txt in enumerate(df['RAPTOR_CPU_Time']):
    ax.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['RAPTOR_CPU_Time'][i]), 
                textcoords="offset points", xytext=(0, -14), ha='center', fontsize=8.5, color='#d95f02', fontweight='bold')

# 5. Formatting & Styling
ax.set_ylabel('CPU Time (ms)', fontsize=12, fontweight='bold')
ax.set_xlabel('Test Case Scenario', fontsize=12, fontweight='bold')
ax.set_title('CPU Time Measurements of CSA and RAPTOR', fontsize=14, fontweight='bold', pad=15)

# Expand Y-axis max limit to 130 ms to prevent top-center legend overlap
ax.set_ylim(-5, 130)

xticklabels = [f"TC{row['TC_Num']}: {row['Scenario']}" for _, row in df.iterrows()]
ax.set_xticks(df['TC_Num'])
ax.set_xticklabels(xticklabels, rotation=35, ha='right', fontsize=9.5)

# Legend placed top-center horizontally
ax.legend(fontsize=10.5, loc='upper center', ncol=2, frameon=True)
ax.grid(True, linestyle='--', alpha=0.5)

# Save high-resolution PNG & Show Plot
plt.savefig('cpu_time_comparison.png', dpi=300)
plt.show()