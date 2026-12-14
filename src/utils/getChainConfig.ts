export const getChainConfig = (chainId: number) => {
  switch (chainId) {
    case 369:
      return {
        routerAddress: "0x0Cf6D948Cf09ac83a6bf40C7AD7b44657A9F2A52" as `0x${string}`,
        // routerAddress:
        //   "0xea73e1dEbC70770520A68Aa393C1d072a529bea9" as `0x${string}`,
        wethAddress:
          "0xA1077a294dDE1B09bB078844df40758a5D0f9a27" as `0x${string}`,
      };
    case 10001:
      return {
        routerAddress:
          "0x4bF29b3D063BE84a8206fb65050DA3E21239Ff12" as `0x${string}`,
        wethAddress:
          "0x7Bf88d2c0e32dE92CdaF2D43CcDc23e8Edfd5990" as `0x${string}`,
      };
    case 146:
      return {
        routerAddress:
          "0xd8016e376e15b20Fc321a37fD69DC42cfDf951Bb" as `0x${string}`,
        wethAddress:
          "0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38" as `0x${string}`,
      };
    case 8453:
      return {
        routerAddress: "0xB12b7C117434B58B7623f994F4D0b4af7BC0Ac37" as `0x${string}`,
        wethAddress:
          "0x4200000000000000000000000000000000000006" as `0x${string}`,
      };
    case 1329:
      return {
        routerAddress:
          "0xb0e99628d884b3f45a312BCFD7A2505Cd711b657" as `0x${string}`,
        wethAddress:
          "0xe30fedd158a2e3b13e9badaeabafc5516e95e8c7" as `0x${string}`,
      };
    case 80094:
      return {
        routerAddress:
          "0x365Ac3b1aB01e34339E3Ff1d94934bFEcB7933e0" as `0x${string}`,
        wethAddress: 
          "0x6969696969696969696969696969696969696969" as `0x${string}`,
      };
    case 30:
      return {
        routerAddress:
          "0x1fb42f76f101f8eb2ed7a12ac16b028500907f80" as `0x${string}`,
        wethAddress:
          "0x542fda317318ebf1d3deaf76e0b632741a7e677d" as `0x${string}`,
      };
    case 56:
      return {
        routerAddress:
          "0x7b9637C7c8Aa45B679eEdBb4b680642410322df1" as `0x${string}`,
        wethAddress:
          "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c" as `0x${string}`,
      };
    case 143:
      return {
        routerAddress:
          "0x867c1fd9341DEC12e4B779C35D7b7C475316b334" as `0x${string}`,
        wethAddress:
          "0x3bd359c1119da7da1d913d1c4d2b7c461115433a" as `0x${string}`,
      };
    case 42161:
      return {
        routerAddress:
          "0xA7772cDBA7739F19dcaE85fe0357929790FD23F9" as `0x${string}`,
        wethAddress:
          "0x82af49447d8a07e3bd95bd0d56f35241523fbab1" as `0x${string}`,
      };
    case 10: 
      return {
        routerAddress:
          "0x686c652d079A370eC97F93B2b4805Ee06aE25d04" as `0x${string}`,
        wethAddress:
          "0x4200000000000000000000000000000000000006" as `0x${string}`,
      };
    case 137: 
      return {
        routerAddress:
          "0x9a64E7a18f5A9edcE3A3728B2C12643FA0cee26B" as `0x${string}`,
        wethAddress:
          "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270" as `0x${string}`,
      };
    case 43114:
      return {
        routerAddress:
          "0xf4e53aAe1D9f27851B03842007D0a8a023317cD2" as `0x${string}`,
        wethAddress:
          "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7" as `0x${string}`,
      };
    case 999: 
      return {
        routerAddress:
          "0xd3c8153351df63287cCD042ba75f6Be2583d939E" as `0x${string}`,
        wethAddress:
          "0x5555555555555555555555555555555555555555" as `0x${string}`,
      };
    case 4663:
      return {
        routerAddress:
          "0x9F6296CA22c647E3Dc651772Ab1255A707db1C38" as `0x${string}`,
        wethAddress:
          "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as `0x${string}`,
      };
    case 99901:
      return {
        routerAddress:
          "0x097797df06707cf77322E3f7620e29Fdb04268d3" as `0x${string}`,
        wethAddress:
          "0xbA876237B0F021A6c6D852d6c26E107997cC5E81" as `0x${string}`,
      };
    case 5042: // Arc: no wrapped native
      return {
        routerAddress:
          "0x2eA2Dd74Fa94eb5e6D2479b5F5d5b986C35691E7" as `0x${string}`,
        wethAddress:
          "0x0000000000000000000000000000000000000000" as `0x${string}`,
      };
    case 25: // Cronos
      return {
        routerAddress:
          "0x097797df06707cf77322E3f7620e29Fdb04268d3" as `0x${string}`,
        wethAddress:
          "0x5C7F8A570d578ED84E63fdFA7b1eE72dEae1AE23" as `0x${string}`,
      };
    default:
      throw new Error(`Chain ${chainId} not supported`);
  }
};