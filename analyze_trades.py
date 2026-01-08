import pandas as pd
import numpy as np

df = pd.read_excel(r'C:\Users\sbril\Downloads\Binance-Spot Trade History-202601081638.xlsx')
df = df.sort_values('Date(UTC)')

print("=" * 60)
print("TRADE BOT ANALYSIS")
print("=" * 60)

total_buys = df[df['Type'] == 'BUY']['Total'].sum()
total_sells = df[df['Type'] == 'SELL']['Total'].sum()

print(f"\nGeneral Stats:")
print(f"  Total operations: {len(df)}")
print(f"  Buys: {len(df[df['Type'] == 'BUY'])}")
print(f"  Sells: {len(df[df['Type'] == 'SELL'])}")
print(f"  Buy total: ${total_buys:.2f}")
print(f"  Sell total: ${total_sells:.2f}")
print(f"  Total PnL: ${total_sells - total_buys:.2f}")

print("\n" + "=" * 60)
print("ANALYSIS BY PAIR")
print("=" * 60)

pair_stats = []
for pair in df['Pair'].unique():
    pair_df = df[df['Pair'] == pair]
    buys = pair_df[pair_df['Type'] == 'BUY']['Total'].sum()
    sells = pair_df[pair_df['Type'] == 'SELL']['Total'].sum()
    pnl = sells - buys
    pnl_pct = (pnl / buys * 100) if buys > 0 else 0
    pair_stats.append({
        'pair': pair,
        'buys': buys,
        'sells': sells,
        'pnl': pnl,
        'pnl_pct': pnl_pct,
        'trades': len(pair_df)
    })

pair_stats_df = pd.DataFrame(pair_stats).sort_values('pnl')

print("\nLOSING pairs:")
losers = pair_stats_df[pair_stats_df['pnl'] < 0]
for _, row in losers.iterrows():
    print(f"  {row['pair']:15} PnL: ${row['pnl']:8.2f} ({row['pnl_pct']:+.2f}%)")

print("\nWINNING pairs:")
winners = pair_stats_df[pair_stats_df['pnl'] >= 0]
for _, row in winners.iterrows():
    print(f"  {row['pair']:15} PnL: ${row['pnl']:8.2f} ({row['pnl_pct']:+.2f}%)")

print(f"\nLosing pairs: {len(losers)}")
print(f"Winning pairs: {len(winners)}")
print(f"Win rate by pairs: {len(winners)/len(pair_stats_df)*100:.1f}%")

print("\n" + "=" * 60)
print("HOLD TIME ANALYSIS")
print("=" * 60)

hold_times = []
for pair in df['Pair'].unique():
    pair_df = df[df['Pair'] == pair].sort_values('Date(UTC)')
    buys = pair_df[pair_df['Type'] == 'BUY']
    sells = pair_df[pair_df['Type'] == 'SELL']

    if len(buys) > 0 and len(sells) > 0:
        first_buy = pd.to_datetime(buys['Date(UTC)'].iloc[0])
        first_sell = pd.to_datetime(sells['Date(UTC)'].iloc[0])
        if first_sell > first_buy:
            hold_time = (first_sell - first_buy).total_seconds() / 60
            hold_times.append({'pair': pair, 'hold_minutes': hold_time})

if hold_times:
    ht_df = pd.DataFrame(hold_times)
    print(f"Average hold time: {ht_df['hold_minutes'].mean():.1f} minutes")
    print(f"Min hold time: {ht_df['hold_minutes'].min():.1f} minutes")
    print(f"Max hold time: {ht_df['hold_minutes'].max():.1f} minutes")
    print(f"Median: {ht_df['hold_minutes'].median():.1f} minutes")

print("\n" + "=" * 60)
print("LOSS/PROFIT SUMMARY")
print("=" * 60)

total_loss = losers['pnl'].sum()
total_profit = winners['pnl'].sum()
print(f"Total losses: ${total_loss:.2f}")
print(f"Total profits: ${total_profit:.2f}")
print(f"Net result: ${total_loss + total_profit:.2f}")

avg_loss = losers['pnl_pct'].mean() if len(losers) > 0 else 0
avg_win = winners['pnl_pct'].mean() if len(winners) > 0 else 0
print(f"\nAverage loss %: {avg_loss:.2f}%")
print(f"Average win %: {avg_win:.2f}%")

print("\n" + "=" * 60)
print("PRICE MOVEMENT ANALYSIS (Losers)")
print("=" * 60)

for _, row in losers.iterrows():
    pair = row['pair']
    pair_df = df[df['Pair'] == pair].sort_values('Date(UTC)')
    buys = pair_df[pair_df['Type'] == 'BUY']
    sells = pair_df[pair_df['Type'] == 'SELL']

    if len(buys) > 0 and len(sells) > 0:
        avg_buy_price = (buys['Total'].sum() / buys['Amount'].sum())
        avg_sell_price = (sells['Total'].sum() / sells['Amount'].sum())
        price_change = (avg_sell_price - avg_buy_price) / avg_buy_price * 100
        print(f"{pair:15}: Buy ${avg_buy_price:.4f} -> Sell ${avg_sell_price:.4f} ({price_change:+.2f}%)")
