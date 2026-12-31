// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
interface P2{function token0() external view returns(address);function getReserves() external view returns(uint112,uint112,uint32);}
contract Read{
  struct R{address token;address pair;address founder;address quote;uint256 rateFounder;uint256 rateHolder;uint256 buy;uint256 sell;uint256 feeFounder;uint256 feeTotal;uint256 waiting;address vaultType;uint256 codeSize;bytes3 code;uint256 poolQuote;uint256 poolToken;uint256 lastTrade;uint256 quoteFounder;uint256 kind;string symbol;}
  address constant H=0xF251F83e40a78868FcfA3FA4599Dad6494E46034; address constant C=0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3;
  function g(address t,string memory s) private view returns(uint256 v){(bool ok,bytes memory r)=t.staticcall{gas:60000}(abi.encodeWithSignature(s));if(ok&&r.length==32)v=abi.decode(r,(uint256));}
  function w(bytes memory a,uint256 i) private pure returns(bytes32 v){assembly{v:=mload(add(add(a,32),mul(i,32)))}}
  function h(address t,string memory s) private view returns(bool){(bool ok,bytes memory r)=t.staticcall{gas:60000}(abi.encodeWithSignature(s));return ok&&r.length==32;}
  constructor(address[] memory T,address[] memory Q){
    R[] memory o=new R[](T.length);
    for(uint256 i;i<T.length;++i){address t=T[i];R memory r=o[i];r.token=t;r.pair=Q[i];
      r.founder=address(uint160(g(t,"founder()")));r.quote=address(uint160(g(t,"quote()")));
      r.rateFounder=g(t,"rateFounder()");r.rateHolder=g(t,"rateHolder()");
      
      {uint256 f=g(t,"feeRate()");r.buy=f;r.sell=f;if(f==0){r.buy=g(t,"feeRateBuy()")+g(t,"buyFeeRate()");r.sell=g(t,"feeRateSell()")+g(t,"sellFeeRate()");}}
      r.quoteFounder=g(t,"quoteFounder()");
      {(bool ok1,bytes memory a)=C.staticcall(abi.encodeWithSignature("tokens(address)",t));
       (bool ok2,bytes memory b)=H.staticcall(abi.encodeWithSignature("getTokenInfo(address)",t));
       if(ok1&&a.length>640&&uint256(w(a,17))==1)r.kind=3;
       else if(ok2&&b.length>=384&&uint256(w(b,1))==uint256(uint160(0x5c952063c7fc8610FFDB798152D69F0B9550762b)))r.kind=h(t,"quoteFounder()")?1:h(t,"feeRateSell()")?2:9;}
      r.feeFounder=g(t,"feeFounder()");r.feeTotal=g(t,"feeDispatched()");r.waiting=g(t,"feeToFounder()");r.vaultType=address(uint160(g(t,"taxVaultTypeId()")));
      r.codeSize=r.founder.code.length;if(r.codeSize>2){bytes memory c=r.founder.code;r.code=bytes3(c);}
      (uint112 a,uint112 b,uint32 l)=P2(Q[i]).getReserves();bool z=P2(Q[i]).token0()==t;
      r.poolQuote=z?b:a;r.poolToken=z?a:b;r.lastTrade=l;
      (bool ok,bytes memory s)=t.staticcall{gas:60000}(abi.encodeWithSignature("symbol()"));if(ok&&s.length>=64)r.symbol=abi.decode(s,(string));}
    bytes memory x=abi.encode(o);assembly{return(add(x,32),mload(x))}
  }}
