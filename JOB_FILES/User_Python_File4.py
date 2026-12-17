import pandas as pd

data={
    "Col1" : [1],
    "Col2" : [2],
    "Col3" : [3]
}
df=pd.DataFrame(data)
print(df)
df.to_csv("FILE/haha.csv", index=False)